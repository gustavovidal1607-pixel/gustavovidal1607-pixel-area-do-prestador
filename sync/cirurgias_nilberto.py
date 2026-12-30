"""Cirurgias de hospital do NILBERTO SIQUEIRA para a aba "Cirurgias" da Area do Prestador (Willian 30/12/2026).

Le (sempre uma COPIA; o original nunca fica aberto) a planilha mestre de cirurgias (SO LEITURA) e as planilhas CONTROLE do
Nilberto (SulAmerica, Petrobras, Unimed, Amil). Para cada cirurgia dele (cirurgiao ou auxiliar, nos 3 hospitais) monta a situacao:
  PENDENTE DE FATURAMENTO (credenciado, aguardando faturar) | REPASSE (nao credenciado / o hospital paga) |
  FATURADO (+ status do faturamento: pago / aguardando pagamento / glosa, lote, guia e valores do controle) |
  RECEBIDO PARTICULAR | REEMBOLSO | SEM DIREITO A AUXILIO
e manda para /api/sync (pacote "cirurgias", troca todas as cirurgias do prestador). Nao credencia nem deduz nada: o status vem
da mestre (regras do Willian) e o faturamento do controle.

  python sync/cirurgias_nilberto.py --json saida.json                        # so gera o JSON
  python sync/cirurgias_nilberto.py --url https://<portal> --login <equipe>  # envia (senha: FATURAS_SYNC_SENHA ou pergunta)
"""
import argparse
import collections
import datetime
import getpass
import json
import os
import re
import shutil
import sys
import tempfile
import unicodedata

import openpyxl

MESTRE = r"Z:\FATURAMENTO\CIRURGIAS\PLANILHA MESTRE DE CIRURGIAS.xlsx"
BASE = r"\\faturasmed\Documents\CONTROLE DE PAGAMENTO"
PRESTADOR = "NILBERTO SIQUEIRA"
ARQS = [("SULAMERICA", BASE + r"\SULAMÉRICA\NILBERTO SIQUEIRA\NILBERTO SIQUEIRA - SULAMÉRICA.xlsx", "CONTROLE"),
        ("PETROBRAS", BASE + r"\PETROBRÁS\NILBERTO SIQUEIRA\NILBERTO SIQUEIRA - PETROBRÁS.xlsx", None),
        ("UNIMED", BASE + r"\UNIMED\NILBERTO SIQUEIRA\NILBERTO SIQUEIRA - UNIMED.xlsx", "CONTROLE"),
        ("AMIL", BASE + r"\AMIL\NILBERTO SIQUEIRA\NILBERTO SIQUEIRA - AMIL.xlsx", None)]
HOSPITAIS = {"D": "Hospital Macaé D'Or", "S": "Hospital São João Batista", "U": "Hospital Unimed"}


def na(s):
    s = ''.join(c for c in unicodedata.normalize('NFD', str(s or '')) if unicodedata.category(c) != 'Mn')
    return re.sub(r'\s+', ' ', s).upper().strip()


def dt(v):
    if isinstance(v, datetime.datetime):
        return v.date()
    if isinstance(v, datetime.date):
        return v
    m = re.match(r'(\d\d)/(\d\d)/(\d{4})', str(v or ''))
    return datetime.date(int(m[3]), int(m[2]), int(m[1])) if m else None


def brl(v):
    return f'{v:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')


def titulo(s):
    s = re.sub(r'\s+', ' ', str(s or '')).strip()
    for a, b in [('ESTERILIZADO RA', 'ESTERILIZADORA'), ('URETERORREN OLITOTRIPSIA', 'URETERORRENOLITOTRIPSIA'),
                 ('RESSEC ENDOSCOPICA', 'RESSECCAO ENDOSCOPICA'), ('UNI LATERAL', 'UNILATERAL')]:
        s = s.replace(a, b)
    return s.capitalize() if s.isupper() else s


SENHAS_BRADESCO = os.path.join(os.path.dirname(os.path.abspath(__file__)), "senhas_bradesco_nilberto.json")   # coletado no Senha Web (login Macaé D'Or) em 30/12/2026
TABELA_BRADESCO = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tabela_bradesco_2026.json")   # TABELA BRADESCO 2026.pdf (FATURAMENTO\\BRADESCO) em json
PASTA_DESCRICOES = r"Z:\FATURAMENTO\CIRURGIAS\HOSPITAL MACAÉ DO'R\DESCRIÇÕES CIRÚRGICAS"
# nome do procedimento (relatorio do hospital / "Adicional:") -> codigo TUSS da tabela Bradesco (nada deduzido fora desta lista)
NOME_CODIGO = [
    ('URETERORRENOLITOTRIPSIA FLEXIVEL', '31102360'), ('URETERORRENOLITOTRIPSIA RIGIDA UNILATERAL A LASER', '31102565'),
    ('URETERORRENOLITOTRIPSIA RIGIDA', '31102379'), ('RETIRADA ENDOSCOPICA DE DUPLO J', '31103472'),
    ('CIRURGIA ESTERILIZADORA MASCULINA', '31205070'), ('TUMOR VESICAL - RESSECCAO ENDOSCOPICA', '31103456'),
    ('URETEROCELE', '31102263'), ('TUMOR DE TESTICULO', '31203116'),
    ('IMPLANTE DE PROTESE URETERAL TRANSCISTOSCOPICA', '31102050'), ('CISTOLITOTRIPSIA A LASER', '31103561'),
    ('RETIRADA ENDOSCOPICA DE CALCULO DE URETER', '31102220'), ('CORPO ESTRANHO - EXTRACAO ENDOSCOPICA', '31103235'),
    ('ORQUIDOPEXIA UNILATERAL', '31203060'),
]


def carregar_senhas():
    try:
        with open(SENHAS_BRADESCO, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return {}


def carregar_tabela():
    try:
        with open(TABELA_BRADESCO, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return {}


def semdireito_texto(cod, codnome, tab):
    nome = codnome.get(str(cod))
    if not nome:
        d = (tab.get(str(cod)) or {}).get('desc', '')
        nome = titulo(d.split('  ')[-1] if d else cod)
    return f'Procedimento {cod} - {nome} não dá direito ao auxílio.'


def convenio_nome(c):
    return {'NOTRE DAME': 'Notre Dame', 'PARTICULAR': 'Particular', 'AMIL': 'Amil', 'MEDISERVICE': 'Mediservice'}.get(c, c.title())


def valor_br(txt):
    try:
        return float(str(txt).replace('.', '').replace(',', '.'))
    except Exception:
        return None


def descricao_cirurgica(atend):
    """(codigos, carater) da transcricao cirurgica do hospital salva em DESCRIÇÕES CIRÚRGICAS\\MM.AAAA\\<atendimento>.pdf; ([], '') se nao houver."""
    a = re.sub(r'\D', '', str(atend or ''))
    if not a or not os.path.isdir(PASTA_DESCRICOES):
        return [], ''
    for mes in sorted(os.listdir(PASTA_DESCRICOES)):
        f = os.path.join(PASTA_DESCRICOES, mes, a + '.pdf')
        if os.path.exists(f):
            try:
                import pymupdf
                doc = pymupdf.open(f)
                txt = '\n'.join(pg.get_text() for pg in doc)
            except Exception:
                return [], ''
            cods = []
            for m in re.finditer(r'(?m)^(\d{8}) - ', txt):
                if m[1] not in cods:
                    cods.append(m[1])
            car = 'U' if re.search(r'Car.{1,3}ter Cir\.\s*\n\s*Urg', txt) else 'E' if re.search(r'Car.{1,3}ter Cir\.\s*\n\s*Eletiv', txt) else ''
            return cods, car
    return [], ''


def calcular_bradesco(tab, codigos, funcao, urgencia, apto, acomodacao, fonte):
    """Valor do repasse pela TABELA BRADESCO 2026 (Willian 30/12/2026, regras de cirurgia da secao 9): principal 100%, demais 50% (mesma via);
    apartamento x2 e urgencia +30% (juntos x2,6); auxiliar = 30% (1o) / 20% (2o) do valor do cirurgiao, so se o principal da direito a
    auxiliar. Sem x2,5 de video (so dos cirurgioes gerais). acomodacao=None: nao confirmada (calculada como enfermaria)."""
    itens, fora = [], []
    for c in codigos:
        v = tab.get(c)
        val = valor_br(v['ind']) if v else None
        if val is None:
            fora.append(c)
            continue
        aux = int(v['nums'][1]) if len(v.get('nums') or []) > 1 else 0
        itens.append((val, c, aux))
    if not itens:
        return None, (('códigos fora da TABELA BRADESCO 2026: ' + ', '.join(fora)) if fora else 'sem códigos'), None, []
    itens.sort(reverse=True)
    cir = round(itens[0][0] + sum(x[0] * 0.5 for x in itens[1:]), 2)
    mult = (2.0 if apto else 1.0) * (1.3 if urgencia else 1.0)
    cir = round(cir * mult, 2)
    partes = ' + '.join(f'{c} R$ {brl(v)}' + ('' if i == 0 else ' (50%)') for i, (v, c, _) in enumerate(itens))
    adic = (' · apartamento x2' if apto else '') + (' · urgência +30%' if urgencia else '')
    if funcao == 'Cirurgião':
        total, quem = cir, 'cirurgião'
    else:
        if itens[0][2] < 1:
            return 0.0, f'sem direito a auxiliar pela tabela ({itens[0][1]}): {partes}', itens[0][1], []
        pct = 0.2 if '2º' in funcao else 0.3
        total, quem = round(cir * pct, 2), f'auxiliar {int(pct * 100)}% do cirurgião (R$ {brl(cir)})'
    pct_l = 1.0 if funcao == 'Cirurgião' else (0.2 if '2º' in funcao else 0.3)
    base = [itens[0][0]] + [x[0] * 0.5 for x in itens[1:]]
    det = [[c, round(b * mult * pct_l, 2)] for (v, c, _), b in zip(itens, base)]
    det[0][1] = round(det[0][1] + (total - sum(x[1] for x in det)), 2)   # sobra do arredondamento na 1a linha
    nota = f'{quem}: {partes}{adic}'
    nota += f' · acomodação {acomodacao.lower()} (senha)' if acomodacao else ' · acomodação não confirmada: calculado como enfermaria (apartamento dobra)'
    nota += f' · fonte: {fonte}'
    if fora:
        nota += ' · código(s) fora da tabela, não incluídos: ' + ', '.join(fora) + ' (confirmar)'
    return total, nota, None, [tuple(x) for x in det]


def codigos_por_nome(proc, obs):
    nomes = [proc]
    m = re.search(r'Adicional: ([^|]+)', obs)
    if m:
        nomes += [x.strip() for x in m[1].split(';') if x.strip()]
    cods, falta = [], []
    for n in nomes:
        nn = na(n)
        c = next((c for k, c in NOME_CODIGO if k in nn), None)
        if c and c not in cods:
            cods.append(c)
        elif not c:
            falta.append(n)
    return cods, falta



def carregar_planilha(caminho, aba, tmp):
    copia = os.path.join(tmp, os.path.basename(caminho))
    shutil.copyfile(caminho, copia)
    wb = openpyxl.load_workbook(copia, read_only=True, data_only=True)
    ws = wb[aba] if aba else wb.worksheets[0]
    rows = list(ws.iter_rows(values_only=True))
    wb.close()
    return [na(x) for x in rows[0]], rows[1:]


def coluna(h, *nomes):
    for n in nomes:
        if na(n) in h:
            return h.index(na(n))
    for n in nomes:
        for i, x in enumerate(h):
            if x.startswith(na(n)):
                return i
    return None


CAMPOS = dict(comp=['COMP', 'COMPETENCIA'], lote=['LOTE'], pac=['PACIENTE', 'NOME DO PACIENTE'], guia=['GUIA'], data=['DATA', 'DATA DO ATENDIMENTO'],
              cod=['CODIGO'], proc=['PROCEDIMENTO', 'NOME DO PROCEDIMENTO'], fat=['VALOR FATURADO'], rec=['VALOR RECEBIDO'],
              glo=['VALOR GLOSADO', 'VALOR DE GLOSA'], dpag=['DATA PAGAMENTO', 'DATA DE PAGAMENTO'], st=['STATUS'])


def montar():
    tmp = tempfile.mkdtemp(prefix='cirurgias_nilberto_')
    try:
        ctl = []
        for conv, arq, aba in ARQS:
            h, rows = carregar_planilha(arq, aba, tmp)
            ix = {k: coluna(h, *v) for k, v in CAMPOS.items()}
            for r in rows:
                if not r or ix['pac'] is None or not r[ix['pac']]:
                    continue
                d = {k: (r[i] if i is not None and i < len(r) else None) for k, i in ix.items()}
                d['conv'] = conv
                ctl.append(d)
        h, rows = carregar_planilha(MESTRE, 'CIRURGIAS', tmp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    codnome = {}
    for c in ctl:
        if c['cod'] and c['proc'] and str(c['cod']) not in codnome:
            codnome[str(c['cod'])] = titulo(c['proc'])
    ix = {n: i for i, n in enumerate(h)}
    iAt, iCar = ix['ATEND'], ix['CARATER CIRURGIA']
    tab = carregar_tabela()
    senhas = carregar_senhas()
    unimed_ref = {}
    iH, iDt, iPac, iCv, iCir, iSit, iObs, iProc = (ix['HOSPITAL'], ix['DATA INICIO'], ix['PACIENTE'], ix['CONVENIO'], ix['CIRURGIAO'],
                                                    ix['SITUACAO'], ix['OBSERVACAO'], ix['PROCEDIMENTO PRINCIPAL'])

    def hospital(v):
        v = na(v)
        return 'D' if 'MACAE' in v else 'S' if 'SAO JO' in v else 'U'

    def convenio(c):
        c = na(c)
        if 'PETRO' in c: return 'PETROBRAS'
        if 'BRADESCO' in c: return 'BRADESCO'
        if 'SUL' in c: return 'SULAMERICA'
        if 'NOTRE' in c: return 'NOTRE DAME'
        if 'INTERCAMBIO' in c: return 'UNIMED INTERCAMBIO'
        if 'UNIMED' in c: return 'UNIMED'
        return c

    def hora(v):
        if isinstance(v, datetime.datetime):
            return v.strftime('%H:%M') if (v.hour or v.minute) else ''
        m = re.search(r'(\d\d:\d\d)', str(v or ''))
        return m[1] if m else ''

    out = []
    for r in rows:
        s = ' '.join(str(x) for x in r if x)
        if not re.search('nilberto', s, re.I):
            continue
        d = dt(r[iDt]); pac = na(r[iPac]); obs = str(r[iObs] or ''); sit_m = str(r[iSit] or '').strip()
        if not d:
            continue
        cv = convenio(r[iCv])
        proc = str(r[iProc] or '')
        if re.fullmatch(r'\d{8}', proc.strip()):
            proc = codnome.get(proc.strip(), 'Código ' + proc.strip())
        proc = titulo(proc)
        if 'NILBERTO' in na(r[iCir]): funcao = 'Cirurgião'
        elif re.search(r'1.\s*aux', obs, re.I): funcao = 'Auxiliar (1º aux.)'
        elif re.search(r'2.\s*aux', obs, re.I): funcao = 'Auxiliar (2º aux.)'
        else: funcao = 'Auxiliar'
        hits = [c for c in ctl if c['conv'] != 'UNIMED' and na(c['pac'])[:18] == pac[:18] and dt(c['data']) and abs((dt(c['data']) - d).days) <= 1
                and (c['conv'] == 'SULAMERICA') == (cv == 'SULAMERICA') and (c['conv'] == 'PETROBRAS') == (cv == 'PETROBRAS')]
        if not hits:   # nome grafado diferente no controle (ex. "GIOVANNA B BATISTA"): 1º nome igual, mesmo dia (+-1) e mesmo convênio
            pn = pac.split(' ')[0]
            hits = [c for c in ctl if c['conv'] != 'UNIMED' and na(c['pac']).split(' ')[0] == pn and len(pn) >= 4 and dt(c['data']) and abs((dt(c['data']) - d).days) <= 1
                    and (c['conv'] == 'SULAMERICA') == (cv == 'SULAMERICA') and (c['conv'] == 'PETROBRAS') == (cv == 'PETROBRAS')]
        fat = round(sum(float(c['fat'] or 0) for c in hits), 2); rec = round(sum(float(c['rec'] or 0) for c in hits), 2)
        glo = round(sum(float(c['glo'] or 0) for c in hits), 2)
        lote = ', '.join(sorted({str(c['lote']) for c in hits} - {'None'})); guia = ', '.join(sorted({str(c['guia']) for c in hits} - {'None'}))
        stl = {na(c['st']) for c in hits}
        dpag = sorted({dt(c['dpag']) for c in hits if dt(c['dpag'])})
        sf = det = ''
        if sit_m.startswith('FATURADO'):
            sit = 'FATURADO'
            if hits:
                if all(x.startswith('RECEBIDO') for x in stl): sf = 'Pago' + (f' em {dpag[-1]:%d/%m/%Y}' if dpag else '')
                elif any('ATUALIZA' in x for x in stl): sf = 'Glosa - aguardando atualização' + (f' (pago R$ {brl(rec)})' if rec else '')
                elif all(x == 'FATURADO' for x in stl): sf = 'Enviado - aguardando pagamento'
                else: sf = ' / '.join(sorted(stl)).capitalize()
                det = f'Lote {lote}' if lote else ''
            else:
                m = re.search(r'lote (\d{10})', obs)
                sf = 'Faturado (não achado no controle)'; det = ('Lote ' + m[1]) if m else ''
        elif sit_m in ('PENDENTE', 'PENDENTE ?'):
            sit = 'PENDENTE DE FATURAMENTO'
            det = 'Aguardando documentação do hospital'
        elif sit_m in ('REPASSE', 'AGUARDANDO PAGAMENTO') and cv.startswith('UNIMED'):
            # Willian 30/12: cirurgia Unimed NAO e repasse: e faturada pelo Hospital Unimed (aguardando pagamento; pago = recebido)
            sit = 'AGUARDANDO PAGAMENTO'; det = 'Faturamento via hospital'
        elif sit_m == 'REPASSE':
            sit = 'REPASSE'; det = 'Repasse pelo hospital'
        elif sit_m == 'AGUARDANDO PAGAMENTO':
            sit = 'AGUARDANDO PAGAMENTO'; det = 'Faturamento via hospital'
        elif sit_m == 'RECEBIDO PARTICULAR':
            sit = 'RECEBIDO PARTICULAR'; det = 'Particular'
        elif sit_m == 'REEMBOLSO':
            sit = 'REEMBOLSO'; det = 'Reembolso: não faturado'
        elif sit_m == 'SEM AUXILIO':
            mcod = re.search(r'(\d{8}) = 0 aux', obs)
            sit = 'SEM DIREITO AO AUXÍLIO'; det = semdireito_texto(mcod[1] if mcod else '31103472', codnome, tab)
        else:
            sit = sit_m
        # ---- valor do REPASSE (Willian 30/12/2026): pela tabela do convenio; sem tabela clara = em branco
        rep_valor, rep_nota, rep_tab = None, '', ''
        rep_det = []   # [(codigo, valor)] do repasse Bradesco
        sd = None
        uni_linhas = []
        if sit == 'REPASSE' and cv == 'BRADESCO':
            rep_tab = 'Bradesco 2026'
            dcods, dcar = descricao_cirurgica(r[iAt])
            sen = senhas.get(f"{d.isoformat()}|{str(r[iPac]).strip()}") or {}
            scods = [c for c in sen.get('codigos', []) if c.startswith('3')]
            falta = []
            if scods:
                cods, fonte = scods, f"senha de internação {sen.get('sol')} no portal Bradesco (códigos autorizados)"
                if dcods and set(dcods) != set(scods):
                    fonte += f"; a descrição cirúrgica lista outros códigos ({', '.join(dcods)}): confirmar"
            elif dcods:
                cods, fonte = dcods, 'descrição cirúrgica do hospital'
            else:
                cods, falta = codigos_por_nome(str(r[iProc] or ''), obs)
                fonte = 'ESTIMADO pelo procedimento principal do relatório do hospital (sem senha/descrição com códigos)'
            car = sen.get('carater') or dcar or str(r[iCar] or '').strip().upper()[:1]
            urg = car[:1] == 'U'
            acom = sen.get('acomodacao') or ''
            apto = bool(acom) and 'ENFERM' not in na(acom)
            if 'ROBOT' in na(r[iProc]):
                rep_nota = 'cirurgia robótica/vídeo: fora da tabela, confirmar com o Willian'
            elif falta:
                rep_nota = 'procedimento sem código na tabela Bradesco: ' + '; '.join(falta)
            else:
                rep_valor, rep_nota, sd, rep_det = calcular_bradesco(tab, cods, funcao, urg, apto, acom, fonte)
                if sd:   # o procedimento nao da direito a auxiliar: nao e repasse, nunca sera recebido (Willian 30/12)
                    sit = 'SEM DIREITO AO AUXÍLIO'; det = semdireito_texto(sd, codnome, tab); rep_valor = None; rep_tab = ''
                if rep_valor is None and not sd:
                    rep_nota = 'valor não calculado: ' + rep_nota
                elif not car:
                    rep_nota += ' · caráter (urgência/eletiva) não informado: calculado como eletiva'
        elif sit == 'AGUARDANDO PAGAMENTO':
            uh = [c for c in ctl if c['conv'] == 'UNIMED' and na(c['pac'])[:18] == pac[:18] and dt(c['data']) and abs((dt(c['data']) - d).days) <= 1]
            if uh:
                fat = round(sum(float(c['fat'] or 0) for c in uh), 2)
                rec = round(sum(float(c['rec'] or 0) for c in uh), 2)
                dpag = sorted({dt(c['dpag']) for c in uh if dt(c['dpag'])})
                guia = ', '.join(sorted({str(c['guia']) for c in uh} - {'None'}))
                if rec >= 0.005:   # ja apareceu no espelho: RECEBIDO, uma linha por codigo pago, com o valor recebido
                    sit = 'RECEBIDO'
                    por = {}
                    for c in uh:
                        k = str(c['cod'])
                        x = por.setdefault(k, {'nome': titulo(c['proc']), 'rec': 0.0, 'dp': set()})
                        x['rec'] += float(c['rec'] or 0)
                        if dt(c['dpag']): x['dp'].add(dt(c['dpag']))
                    uni_linhas = [dict(codigo=k, procedimento=v['nome'], faturado=0.0, recebido=round(v['rec'], 2), glosado=0.0,
                                       data_pagamento=max(v['dp']).isoformat() if v['dp'] else '') for k, v in por.items() if v['rec'] >= 0.005]
                    fat = 0.0
                else:   # ainda nao apareceu no espelho: aguardando; valor so se houver no controle
                    uni_linhas = []
        elif sit == 'REPASSE':
            rep_tab = convenio_nome(cv)
            rep_nota = f'sem tabela {rep_tab} definida: valor em branco, confirmar com o Willian'
        if sit not in ('FATURADO', 'RECEBIDO', 'AGUARDANDO PAGAMENTO'):
            fat = rec = glo = 0.0; lote = guia = ''; dpag = []
        if sit in ('RECEBIDO', 'AGUARDANDO PAGAMENTO'):
            glo = 0.0; lote = ''
        # ---- linhas por CODIGO (Willian 30/12): uma linha por procedimento, do jeito faturado/recebido/calculado
        base = dict(data=d.isoformat(), hora=hora(r[iDt]), hospital=HOSPITAIS[hospital(r[iH])], paciente=str(r[iPac]).strip(), convenio=cv,
                    funcao=funcao, cirurgiao=str(r[iCir]).strip(), situacao=sit, lote=lote, guia=guia,
                    cirurgia_id=f"{r[iH] and hospital(r[iH])}|{d.isoformat()}|{na(r[iPac])}|{na(r[iCir])[:12]}|{na(proc)[:20]}")

        def nome_cod(c):
            return codnome.get(str(c)) or titulo(((tab.get(str(c)) or {}).get('desc', '') or str(c)).split('  ')[-1])
        L = []
        if sit == 'FATURADO' and hits:
            por = collections.OrderedDict()
            for c in sorted(hits, key=lambda c: -float(c['fat'] or 0)):
                por.setdefault(str(c['cod']), []).append(c)
            for k, cs in por.items():
                f1 = round(sum(float(c['fat'] or 0) for c in cs), 2); r1 = round(sum(float(c['rec'] or 0) for c in cs), 2); g1 = round(sum(float(c['glo'] or 0) for c in cs), 2)
                st1 = {na(c['st']) for c in cs}; dp1 = sorted({dt(c['dpag']) for c in cs if dt(c['dpag'])})
                if all(x.startswith('RECEBIDO') for x in st1): sf1 = 'Pago' + (f' em {dp1[-1]:%d/%m/%Y}' if dp1 else '')
                elif any('ATUALIZA' in x for x in st1): sf1 = 'Glosa - aguardando atualização' + (f' (pago R$ {brl(r1)})' if r1 else '')
                elif all(x == 'FATURADO' for x in st1): sf1 = 'Enviado - aguardando pagamento'
                else: sf1 = ' / '.join(sorted(st1)).capitalize()
                L.append(dict(codigo=k, procedimento=titulo(cs[0]['proc']), faturado=f1, recebido=r1, glosado=g1, status_fat=sf1,
                              data_pagamento=dp1[-1].isoformat() if dp1 else ''))
        elif uni_linhas:
            L = uni_linhas
        elif sit == 'REPASSE' and rep_det:
            L = [dict(codigo=c, procedimento=nome_cod(c), repasse_valor=v) for c, v in rep_det]
        elif sit == 'SEM DIREITO AO AUXÍLIO':
            mcod = re.search(r'Procedimento (\d{8}) -', det)
            L = [dict(codigo=mcod[1] if mcod else '', procedimento=proc)]
        if not L:
            L = [dict(codigo='', procedimento=proc, faturado=fat, recebido=rec, glosado=glo, status_fat=sf,
                      data_pagamento=dpag[-1].isoformat() if dpag else '', repasse_valor=rep_valor)]
        for n_, ln in enumerate(L):
            o = dict(base, status_fat=sf, detalhe=det, faturado=0.0, recebido=0.0, glosado=0.0, data_pagamento='', repasse_valor=None,
                     repasse_nota=rep_nota if n_ == 0 else '', repasse_tabela=rep_tab, ordem=n_)
            o.update(ln)
            out.append(o)
        continue
        out.append(dict(data=d.isoformat(), hora=hora(r[iDt]), hospital=HOSPITAIS[hospital(r[iH])], paciente=str(r[iPac]).strip(), convenio=cv,
                        procedimento=proc, funcao=funcao, cirurgiao=str(r[iCir]).strip(), situacao=sit, status_fat=sf, detalhe=det, lote=lote, guia=guia,
                        faturado=fat, recebido=rec, glosado=glo, data_pagamento=dpag[-1].isoformat() if dpag else '',
                        repasse_valor=rep_valor, repasse_nota=rep_nota, repasse_tabela=rep_tab))
    out.sort(key=lambda x: (x['data'], x['hora'], x['cirurgia_id'], x['ordem']), reverse=False)
    out.sort(key=lambda x: (x['data'], x['hora']), reverse=True)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url")
    ap.add_argument("--login", default=os.environ.get("FATURAS_SYNC_LOGIN"))
    ap.add_argument("--json")
    a = ap.parse_args()
    dados = montar()
    print(len({o["cirurgia_id"] for o in dados}), "cirurgias,", len(dados), "linhas", dict(collections.Counter(o["situacao"] for o in dados if o["ordem"] == 0)))
    if a.json:
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump(dados, f, ensure_ascii=False, indent=1)
    if a.url:
        if not a.login:
            ap.error("informe --login")
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from sincronizar import Portal
        portal = Portal(a.url)
        portal.entrar(a.login, os.environ.get("FATURAS_SYNC_SENHA") or getpass.getpass(f"Senha de {a.login} no portal: "))
        limpo = [{k: v for k, v in o.items() if k not in ('repasse_nota', 'repasse_tabela')} for o in dados]   # nada interno vai para o prestador
        print(portal._post("/api/sync", {"prestador": PRESTADOR, "convenio": "CIRURGIAS", "arquivo": "Controle de Cirurgias", "cirurgias": limpo}))
        portal.sair()


if __name__ == "__main__":
    main()
