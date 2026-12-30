#!/usr/bin/env python3
"""Sincroniza as planilhas de controle de pagamento com o portal do prestador.

Para cada prestador da lista PRESTADORES, procura em
  \\\\faturasmed\\Documents\\CONTROLE DE PAGAMENTO\\<CONVENIO>\\<PRESTADOR>\\<PRESTADOR> - <CONVENIO>.xlsx
COPIA a planilha para uma pasta temporária (o original nunca é aberto para
escrita — os robôs usam esses arquivos), lê a aba CONTROLE (ou a aba que tiver
o cabeçalho certo), normaliza as linhas e manda para POST /api/sync, um
convênio por vez. O portal troca todas as linhas daquele prestador+convênio.

Uso:
  python sync/sincronizar.py --url https://<portal> --login <usuario.equipe>   (senha: FATURAS_SYNC_SENHA ou pergunta)
  python sync/sincronizar.py --url http://localhost:3000 --token teste         (token, se SYNC_TOKEN existir no portal)
  python sync/sincronizar.py --json saida.json                                 (só gera o JSON, não envia)
  python sync/sincronizar.py --prestador "RENAN BRITO" --url ... --login ...

Autenticação: login de um usuário da EQUIPE Faturas Med (perfil equipe) OU o
token SYNC_TOKEN. A senha nunca fica em arquivo: vem da variável de ambiente
FATURAS_SYNC_SENHA ou é pedida no terminal.

Variáveis de ambiente aceitas: PORTAL_URL, FATURAS_SYNC_LOGIN, FATURAS_SYNC_SENHA,
SYNC_TOKEN, CONTROLE_PAGAMENTO (pasta base).
Requer: Python 3.8+ e openpyxl.
"""

import argparse
import datetime as dt
import getpass
import http.cookiejar
import json
import re
import os
import shutil
import sys
import tempfile
import unicodedata
import urllib.error
import urllib.request

import openpyxl

PASTA_BASE = r"\\faturasmed\Documents\CONTROLE DE PAGAMENTO"

# Prestadores sincronizados (nome igual ao da pasta e ao cadastro do portal).
PRESTADORES = [
    "ADRIANO LIMA", "ALEXANDRE NEAGELE", "ANCARDIO", "ANGIOMED", "AZUL OFTALMOLOGIA",
    "BOCKUS", "BRUNO SANTOS", "CAEM", "CARLA MARCELI", "CDT", "CENTRUS",
    "CHRISTIANO MANHÃES", "CLAUDIA LEMOS", "CLAYTON CESAR", "CLINICAR", "CORPO & MENTE",
    "FABIO PESSANHA BRITO", "FACIAL CARE", "FELIPE CURVELO", "FERNANDO DE SIQUEIRA",
    "FERNANDO LINHARES", "GABRIEL FABRIS", "GUTO MAXILO", "HMS RIO", "HS ENDOSCOPIA",
    "HUMBERTO HENRIQUE", "IMN - MACAÉ", "IMN - RO", "INSPIRAR", "INTEGRADA INFANTIL",
    "IRNAK", "JOÃO GUILHERME", "JOSÉ CARLOS DE MENEZES", "LUCAS MISSIBA PJ",
    "MARCELO RAPOSO", "MARCELO SOARES NEVES", "MAXILO FACIAL", "MS SANTOS", "MULTIFISIO",
    "NATHALIA SABER DE ANDRADE", "NILBERTO SIQUEIRA", "NILTON", "NORTEMED", "OXIGENIO", "PAM",
    "PATHOLOGY", "PAULA BECKER", "PEDRO MAY", "RAFAEL PEÇANHA", "RENAN BRITO",
    "RODRIGO LOUREIRO-HMS", "SAMIRA SALIM DE CARVALHO",
    "VERONICA RODRIGUES", "VINICIUS ANTUNES",
]

# Pastas com OUTRO nome que pertencem ao mesmo prestador (planilhas somadas no
# portal): {prestador: {pasta: nome do médico}}. As linhas dessas pastas entram
# com esse médico (o portal deixa ver por médico ou tudo junto). Nas planilhas
# que têm a coluna MÉDICO (Azul), o médico vem da coluna.
# CAEM na Petrobras fatura como pessoa física; a Azul tem uma pasta por médico na Unimed.
PASTAS_EXTRAS = {
    "CAEM": {"CLAUDIO LUIZ LOURENÇO": "CLAUDIO LUIZ LOURENÇO"},
    "CENTRUS": {"FERNANDO LINHARES": "FERNANDO LINHARES"},
    "PAM": {"PEDRO MAY": "PEDRO MAY"},   # Willian 23/11: mesmo prestador
    # "ANGIOMED": {"FABIO PESSANHA BRITO": ...} TIRADO 22/12 (Willian): Angiomed = PJ (Bradesco + Unimed exames); Fábio PF (Petrobras + Unimed consultas) na área dele
    "PATHOLOGY": {"CARLA MARCELI": "CARLA MARCELI", "VERONICA RODRIGUES": "VERONICA RODRIGUES"},   # Willian 24/11: juntas na Pathology   # Willian 23/11: mesmo prestador, produção junto na Centrus
    "HS ENDOSCOPIA": {"HUMBERTO HENRIQUE": "HUMBERTO HENRIQUE"},   # Willian 15/12: Humberto dentro da área da HS
    "IMN - MACAÉ": {"IMN - RO": "RIO DAS OSTRAS"},   # Willian 17/12: IMN unificado (login imn), Rio das Ostras dentro
    "AZUL OFTALMOLOGIA": {"ERICK MARCET - AZUL OFTALMOLOGIA": "ERICK MARCET",
                          "RACHEL CAMARGO - AZUL OFTALMOLOGIA": "RACHEL CAMARGO"},
}

# Planilha com o nome escrito errado pelos robôs (pasta certa): pasta -> começo do nome do arquivo.
NOME_ARQUIVO_ERRADO = {"HS ENDOSCOPIA": "HS ENDORCOPIA"}   # 15/12: "HS ENDORCOPIA - UNIMED/MEDISERVICE.xlsx" não subia

# Pasta extra que aparece como convênio separado no prestador principal: (prestador, pasta) -> sufixo.
SUFIXO_CONVENIO_PASTA = {("HS ENDOSCOPIA", "HUMBERTO HENRIQUE"): " PF",
                         ("IMN - MACAÉ", "RIO DAS OSTRAS"): " - RIO DAS OSTRAS"}   # Willian 15/12: Humberto PF dentro da HS

# Willian 16/12: linhas de OUTRO prestador que também aparecem na área de um médico, como REPASSE
# (o outro prestador recebe e paga o médico). {prestador: [(pasta de origem, filtro no MÉDICO, sufixo do convênio)]}.
# Só entram as linhas cujo MÉDICO contém o filtro; a área do prestador de origem continua igual.
REPASSE_DE_OUTRO = {
    "RAFAEL PEÇANHA": [("ANGIOMED", "RAFAEL", " - ANGIOMED (REPASSE)")],
}

# Campo normalizado -> nomes possíveis do cabeçalho (já sem acento, maiúsculo).
# Bradesco/SulAmérica/Petrobras usam os nomes curtos; Unimed usa os longos.
CAMPOS = {
    "operadora": ["CONVENIO"],
    "comp": ["COMP", "COMPETENCIA"],
    "lote": ["LOTE"],
    "data_lote": ["DATA LOTE", "DATA DE FATURAMENTO", "DATA DO LOTE"],
    "tipo": ["TIPO", "TIPO DE GUIA"],
    "paciente": ["PACIENTE", "NOME DO PACIENTE"],
    "matricula": ["MATRICULA", "CARTEIRINHA", "CARTEIRA"],
    "guia": ["GUIA", "NUMERO DA GUIA"],
    "senha": ["SENHA", "SENHA DE AUTORIZACAO"],   # Gustavo 09/12: senha da guia em Faturas (lote aberto)
    "data": ["DATA", "DATA DO ATENDIMENTO", "DATA ATENDIMENTO"],
    "grau": ["GRAU"],
    "codigo": ["CODIGO", "CODIGO DO PROCEDIMENTO"],
    "procedimento": ["PROCEDIMENTO", "NOME DO PROCEDIMENTO"],
    "qtd": ["QTD", "QUANTIDADE"],
    "faturado": ["VALOR FATURADO"],
    "recebido": ["VALOR RECEBIDO"],
    "glosado": ["VALOR GLOSADO", "VALOR DE GLOSA"],
    "data_pagamento": ["DATA PAGAMENTO", "DATA DE PAGAMENTO"],
    "status": ["STATUS"],
    "motivo_glosa": ["MOTIVO DE GLOSA", "CRITICA DE GLOSA"],
    "medico": ["MEDICO", "NOME DO MEDICO", "MEDICO EXECUTANTE", "PROFISSIONAL", "EXECUTANTE"],
    "previsao_pagamento": ["PREVISAO DE PAGAMENTO", "PREVISAO PAGAMENTO", "PREVISAO"],
    # Recurso de glosa (Bradescolino): a linha baixada como recurso guarda o pagamento original aqui.
    "status_inicial": ["STATUS INICIAL"],
    "data_pagamento_inicial": ["DATA DO PAGAMENTO INICIAL"],
    # Resposta do recurso escrita na planilha (aba Recursos do portal: por que o recurso foi negado).
    "resposta_operadora": ["RESPOSTA DA OPERADORA"],
    # Gustavo 09/12/2026 (OXIGENIO, status da planilha manda): justificativa da glosa / do recurso e observação.
    "justificativa": ["JUSTIFICATIVA DE GLOSA", "JUSTIFICATIVA"],
    "observacao": ["OBSERVACAO", "OBSERVACOES"],
}
# A OBSERVAÇÃO da planilha também guarda anotação interna dos robôs ("INCLUÍDO PELO COORDENADOR ...", "BAIXA PELO
# EXTRATO ...", "CHAMADO ..."): só vai para o portal nas linhas de glosa/recurso (o texto do recurso fica nela).
STATUS_COM_OBSERVACAO = ("ACATAD", "RECURS", "ATENC", "GLOS", "NEGAD", "PARCIAL")


def obs_interna(texto):
    """Anotação dos robôs na OBSERVAÇÃO (não vai para o prestador): 'PAGO R$ ... - NÃO BAIXADO: ...' (Facial Care),
    'INCLUÍDO ...', 'BAIXA PELO ...', 'CHAMADO ...', 'Faturado pelo Hospital ...'."""
    t = sem_acento(texto)
    return "NAO BAIXADO" in t or t.startswith(("INCLUIDO", "BAIXA PELO", "CHAMADO", "FATURADO PELO"))
OBRIGATORIOS = ["comp", "guia", "faturado"]

# Fora da Unimed, data do lote no dia 01 é tratada como marcador de mês (não é
# a data real de envio): a linha fica com a coluna COMP. Na Unimed a DATA DE
# FATURAMENTO é sempre dia 01 e vale o mês dela (mês de envio).
DIA_01_E_MARCADOR = True

# Regra da competência pela pausa nos envios (ver competencias_por_envio).
PAUSA_MINIMA_DIAS = 7
PRIMEIRO_GRUPO_ATE_DIA = 15
# Corte informado pelo Willian (fechamento da competência anterior no escritório): no mês da chave, lote
# enviado ATÉ a data é da competência anterior e depois dela é do mês vigente. Vale para todos os prestadores
# (menos Unimed e Petrobrás, que são pelo mês de envio) e manda sobre a regra da pausa / 5º dia útil.
CORTES_COMPETENCIA = {
    "2026-11": "2026-11-13",   # Willian 23/11: lotes fechados até 13/11 = competência 10/2026
}
DIA_UTIL_LIMITE = 5

# Executante das linhas sem médico na planilha (Willian 23/11: Centrus aparece como CENTRUS, não "sem médico informado").
EXECUTANTE_PADRAO = {"CENTRUS": "CENTRUS", "PAM": "PAM", "ANGIOMED": "ANGIOMED", "PATHOLOGY": "PATHOLOGY"}

# Prestadores com a aba "Lotes Bradesco" no portal (Willian 24/11: só a PATHOLOGY). Para eles o sync lê também
# as respostas de recurso de glosa (XML TISS RESPOSTA_RECURSO_GLOSA que a Vera baixa em
# <pasta do prestador>\Demonstrativos\Recursos) e põe em cada linha o valor recursado e o acatado pela operadora
# (casando por lote + guia + data + código, como o Bradescolino). Os outros prestadores não mudam.
# Gustavo 26/11: também a INTEGRADA INFANTIL (aba Recursos: data do recurso e protocolo vêm do XML quando
# a planilha não tem "RECURSADO DIA dd/mm/aaaa" no STATUS / STATUS INICIAL).
# Willian 02/12/2026: guia de um médico que a planilha não identifica (ex.: Azul no Bradesco) -> sync/medico_por_guia.json
try:
    MEDICO_POR_GUIA = {k: v for k, v in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "medico_por_guia.json"),
                       encoding="utf-8")).items() if not k.startswith("_")}
except FileNotFoundError:
    MEDICO_POR_GUIA = {}

RECURSOS_XML = {"PATHOLOGY", "INTEGRADA INFANTIL"}

# Gustavo 03/12/2026: para estes prestadores a Unimed aparece SEPARADA no portal (Unimed Macaé / Unimed Intercâmbio),
# pela coluna CONVÊNIO da planilha (UNIMED MACAÉ / UNIMED INTER). Os outros prestadores seguem com "UNIMED" só.
UNIMED_SEPARADA = {"MARCELO RAPOSO", "NILTON"}


def unimed_da_linha(operadora):
    o = sem_acento(operadora or "").upper()
    if "MACAE" in o:
        return "UNIMED MACAÉ"
    if "INTER" in o:
        return "UNIMED INTERCÂMBIO"
    if "NACIONAL" in o:
        return "UNIMED NACIONAL"
    return "UNIMED"


def sem_acento(texto):
    """'Motivo de  glosa' -> 'MOTIVO DE GLOSA' (sem acento, um espaço)."""
    t = unicodedata.normalize("NFD", str(texto or ""))
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return " ".join(t.upper().split())


def so_digitos(v):
    return "".join(c for c in str(texto_id(v) or "") if c.isdigit())


def convenio_da_linha(fonte, matricula, lote):
    """Convênio normalizado da linha. Regra da casa para o Bradesco:
    carteirinha começando com 954 = BRADESCO OPERADORA, o resto = BRADESCO SAÚDE;
    sem carteirinha, pelo lote/protocolo: 341 = Operadora, 340 = Saúde."""
    if sem_acento(fonte) != "BRADESCO":
        return fonte
    m = so_digitos(matricula)
    if m:
        return "BRADESCO OPERADORA" if m.startswith("954") else "BRADESCO SAÚDE"
    l = so_digitos(lote)
    if l.startswith("341"):
        return "BRADESCO OPERADORA"
    return "BRADESCO SAÚDE"


def mapear_cabecalho(linha):
    """Devolve {campo: índice da coluna}. A primeira coluna com o nome vence."""
    nomes = [sem_acento(c) for c in linha]
    mapa = {}
    for campo, opcoes in CAMPOS.items():
        for opcao in opcoes:
            if opcao in nomes:
                mapa[campo] = nomes.index(opcao)
                break
    return mapa


def valor_json(v):
    if isinstance(v, dt.datetime):
        return v.date().isoformat()
    if isinstance(v, dt.date):
        return v.isoformat()
    if isinstance(v, float) and v.is_integer() and abs(v) > 1e6:
        return str(int(v))  # número de guia/lote lido como float
    return v


def texto_id(v):
    """Lote, guia, código: sempre texto, sem '.0'."""
    if v is None:
        return None
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    t = str(v).strip()
    return t or None


def competencia(v):
    if isinstance(v, (dt.datetime, dt.date)):
        return f"{v.year:04d}-{v.month:02d}"
    t = str(v or "").strip()
    for formato in ("%m/%Y", "%m.%Y", "%Y-%m", "%d/%m/%Y", "%Y-%m-%d"):
        try:
            d = dt.datetime.strptime(t[:10], formato)
            return f"{d.year:04d}-{d.month:02d}"
        except ValueError:
            pass
    return None


def como_data(v):
    if isinstance(v, dt.datetime):
        return v.date()
    if isinstance(v, dt.date):
        return v
    t = str(v or "").strip()[:10]
    for formato in ("%d/%m/%Y", "%Y-%m-%d"):
        try:
            return dt.datetime.strptime(t, formato).date()
        except ValueError:
            pass
    return None


def pascoa(ano):
    """Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher)."""
    a, b, c = ano % 19, ano // 100, ano % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    mes = (h + l - 7 * m + 114) // 31
    dia = (h + l - 7 * m + 114) % 31 + 1
    return dt.date(ano, mes, dia)


def feriados(ano):
    """Feriados nacionais + Carnaval (seg/ter) e Corpus Christi, que param o envio."""
    p = pascoa(ano)
    fixos = [(1, 1), (4, 21), (5, 1), (9, 7), (10, 12), (11, 2), (11, 15), (11, 20), (12, 25)]
    moveis = [p - dt.timedelta(days=48), p - dt.timedelta(days=47), p - dt.timedelta(days=2), p + dt.timedelta(days=60)]
    return {dt.date(ano, m, d) for m, d in fixos} | set(moveis)


def dia_util(ano, mes, n=DIA_UTIL_LIMITE):
    """n-ésimo dia útil do mês (seg-sex, sem feriado)."""
    fer = feriados(ano)
    d, conta = dt.date(ano, mes, 1), 0
    while True:
        if d.weekday() < 5 and d not in fer:
            conta += 1
            if conta == n:
                return d
        d += dt.timedelta(days=1)


def mes_anterior(ano, mes):
    return (ano - 1, 12) if mes == 1 else (ano, mes - 1)


def competencias_por_envio(datas):
    """Regra do Willian para as datas de envio/fechamento dos lotes de UM
    prestador + convênio. Para cada mês: ordena as datas e acha a maior pausa
    entre envios seguidos. Se a pausa for >= 7 dias e o primeiro grupo terminar
    até o dia 15, o primeiro grupo é da competência anterior e o resto do mês
    vigente. Sem pausa assim: se todos os envios do mês estão até o 5º dia útil,
    o mês todo é da competência anterior; senão, do mês vigente.
    Devolve ({data: 'AAAA-MM'}, [detalhe por mês])."""
    por_mes = {}
    for d in sorted(set(datas)):
        por_mes.setdefault((d.year, d.month), []).append(d)
    comp, detalhe = {}, []
    for (ano, mes), ds in sorted(por_mes.items()):
        ant = "%04d-%02d" % mes_anterior(ano, mes)
        vig = "%04d-%02d" % (ano, mes)
        quinto = dia_util(ano, mes)
        corte = CORTES_COMPETENCIA.get(vig)
        if corte:
            corte_d = dt.date.fromisoformat(corte)
            grupos = [(g, c) for g, c in (([d for d in ds if d <= corte_d], ant), ([d for d in ds if d > corte_d], vig)) if g]
            for g, c in grupos:
                for d in g:
                    comp[d] = c
            detalhe.append({"mes": vig, "motivo": f"corte do escritório: até {corte_d:%d/%m} -> anterior", "grupos": [([d.isoformat() for d in g], c) for g, c in grupos]})
            continue
        gaps = [((ds[i + 1] - ds[i]).days, i) for i in range(len(ds) - 1)]
        maior, corte = max(gaps) if gaps else (0, -1)
        if maior >= PAUSA_MINIMA_DIAS and ds[corte].day <= PRIMEIRO_GRUPO_ATE_DIA:
            grupos = [(ds[:corte + 1], ant), (ds[corte + 1:], vig)]
            motivo = f"pausa de {maior} dias depois de {ds[corte]:%d/%m}"
        elif ds[-1] <= quinto:
            grupos = [(ds, ant)]
            motivo = f"todos até o 5º dia útil ({quinto:%d/%m})"
        elif ds[0] <= quinto:
            # Willian 23/11: sem pausa, o que foi enviado até o 5º dia útil é da competência anterior
            ate = [d for d in ds if d <= quinto]
            grupos = [(ate, ant), ([d for d in ds if d > quinto], vig)]
            motivo = f"até o 5º dia útil ({quinto:%d/%m}) -> anterior; depois -> vigente"
        else:
            grupos = [(ds, vig)]
            motivo = f"sem pausa >= {PAUSA_MINIMA_DIAS} dias e envios depois do 5º dia útil ({quinto:%d/%m})" if gaps else f"envio depois do 5º dia útil ({quinto:%d/%m})"
        for g, c in grupos:
            for d in g:
                comp[d] = c
        detalhe.append({"mes": vig, "motivo": motivo, "grupos": [([d.isoformat() for d in g], c) for g, c in grupos]})
    return comp, detalhe


# Gustavo 23/11/2026: a coluna COMP da planilha MANDA quando está preenchida
# (ele mantém as competências à mão). A regra pela data do lote só vale para
# linha sem COMP.
PLANILHA_MANDA_ATE = dt.date(2026, 11, 1)   # Gustavo 23/11 noite: SÓ INTEGRADA - lote enviado antes disto = COMP da planilha (bater com os resumos)
# Gustavo 30/11/2026: nestes prestadores a coluna COMP da planilha SEMPRE manda (ela é acertada pela competência
# dos lotes fechados no G2 = mês do atendimento), para a Área do Prestador bater com o G2.
PLANILHA_MANDA_PRESTADORES = {"FACIAL CARE"}
# Willian 04/12/2026: na Petrobras da OXIGENIO (quem fatura é o Hospital São João Batista; DATA LOTE = data do scan,
# status AGUARDANDO REPASSE) a competência é a coluna COMP da planilha, não o mês do envio. (convênio, prestador)
# sem acento. Os outros prestadores da Petrobras continuam pelo mês de envio.
PLANILHA_MANDA_CONVENIO_PRESTADOR = {("PETROBRAS", "OXIGENIO"), ("CASSI", "OXIGENIO"), ("SUS", "OXIGENIO"), ("MEDSENIOR", "FACIAL CARE")}  # Cassi: Gustavo 09/12 (lote de 09/12 = comp 10/2026)  # SUS Oxigênio: Willian 30/12 (fatura de nov lançada em 17/12 = comp 11/2026)
# Gustavo 09/12/2026: na Amil da OXIGENIO a DATA LOTE dia 01 é a data REAL do envio (protocolos 6033444255 e
# 6033630409 enviados em 01/12/2026, capas em Z:\FATURAMENTO\AMIL), não marcador de mês: entra na regra do 5º dia útil.
DIA_01_REAL_CONVENIO_PRESTADOR = {("AMIL", "OXIGENIO"), ("AMIL", "MARCELO SOARES NEVES")}  # Marcelo: Gustavo 09/12
# Willian 12/12/2026: na Amil a competência depende da PREVISÃO DE PAGAMENTO do protocolo: fechou no mês e a previsão é
# o mês seguinte = competência ANTERIOR ao envio; previsão dois meses depois (a operadora já mudou) = mês do envio.
# Vale para TODOS os prestadores da Amil (Willian 12/12, depois do Felipe). Lote antigo sem previsão na planilha: usa o
# mês em que a Amil PAGOU; sem previsão e sem pagamento: regra geral. (convênio, prestador) ou só o convênio.
PREVISAO_MANDA_CONVENIO_PRESTADOR = {("AMIL", "FELIPE CURVELO")}
PREVISAO_MANDA_CONVENIOS = {"AMIL"}
PLANILHA_MANDA = False   # Willian 23/11 tarde: competência pela regra da pausa / 5º dia útil (Unimed = mês de envio); COMP só quando não há data


def aplicar_competencias(linhas, convenio="", planilha_antes=False, planilha_sempre=False, dia01_real=False):
    """Competência de cada linha. Com PLANILHA_MANDA, a coluna COMP preenchida
    prevalece; o cálculo abaixo só preenche as linhas sem COMP.
    - UNIMED (Voxis): o próprio MÊS DE ENVIO do lote (a Unimed fecha do dia 1 ao
      último dia do mês). Aqui a DATA DE FATURAMENTO vem sempre no dia 01, mas
      o mês dela é o mês de envio. Sem data: coluna COMP.
    - Demais convênios: regra da pausa / 5º dia útil (competencias_por_envio)
      sobre as datas do lote; sem data (ou dia 01, que é só marcador): coluna COMP."""
    detalhe = _competencias_pela_data(linhas, convenio, dia01_real)
    for l in linhas:
        if not l["comp_planilha"]:
            continue
        d = como_data(l.get("data_lote"))
        # Gustavo 23/11 noite: SÓ na INTEGRADA, o que foi enviado ANTES de PLANILHA_MANDA_ATE segue a COMP da
        # planilha (conferida com os resumos enviados); dali pra frente, a regra do Willian.
        if PLANILHA_MANDA or planilha_sempre or not d or (planilha_antes and d < PLANILHA_MANDA_ATE):
            l["comp"] = l["comp_planilha"]
    return detalhe


# Willian 30/12/2026, NILBERTO SIQUEIRA (UROCLIN): a competência das CONSULTAS e dos SADT é o MÊS DA DATA DE REALIZAÇÃO
# (atendimento), não o mês do envio. Honorário/GIH (cirurgias) continua pela regra do convênio. Só este prestador.
COMP_REALIZACAO_PRESTADORES = {"NILBERTO SIQUEIRA"}


def competencia_pela_realizacao(linhas):
    for l in linhas:
        t = sem_acento(l.get("tipo"))
        if t.startswith(("GIH", "HONOR", "CIRURG")):
            continue
        d = como_data(l.get("data"))
        if d:
            l["comp"] = f"{d.year:04d}-{d.month:02d}"


def competencia_pela_previsao(linhas):
    """Willian 12/12: previsão até o mês seguinte ao envio = competência anterior ao envio; depois disso = mês do envio.
    Sem previsão: o mês do pagamento. Mesmo lote = mesma competência."""
    prev, pag = {}, {}
    for l in linhas:
        k = (str(l.get("lote")), str(l.get("data_lote")))
        for campo, mapa in (("previsao_pagamento", prev), ("data_pagamento", pag)):
            x = como_data(l.get(campo))
            if x and (k not in mapa or x < mapa[k]):
                mapa[k] = x
    ref = {**pag, **prev}   # previsão manda; sem ela, o 1º pagamento do lote
    for l in linhas:
        d = como_data(l.get("data_lote"))
        p = ref.get((str(l.get("lote")), str(l.get("data_lote"))))
        if not d or not p:
            continue
        meses = (p.year - d.year) * 12 + p.month - d.month
        l["comp"] = "%04d-%02d" % (mes_anterior(d.year, d.month) if meses <= 1 else (d.year, d.month))


def _competencias_pela_data(linhas, convenio="", dia01_real=False):
    if sem_acento(convenio).startswith(("UNIMED", "PETROBRAS")):   # Willian 23/11: Petrobrás igual à Unimed (mês de envio)
        por_mes = {}
        for l in linhas:
            d = como_data(l.get("data_lote"))
            l["comp"] = f"{d.year:04d}-{d.month:02d}" if d else l["comp_planilha"]
            if d:
                por_mes.setdefault(l["comp"], set()).add(d)
        return [{"mes": m, "motivo": "Unimed/Petrobrás: competência = mês de envio",
                 "grupos": [(sorted(x.isoformat() for x in ds), m)]} for m, ds in sorted(por_mes.items())]
    datas = {}
    for l in linhas:
        d = como_data(l.get("data_lote"))
        if d and not (DIA_01_E_MARCADOR and d.day == 1 and not dia01_real):
            datas[id(l)] = d
    mapa, detalhe = competencias_por_envio(datas.values())
    for l in linhas:
        d = datas.get(id(l))
        l["comp"] = mapa[d] if d else l["comp_planilha"]
    return detalhe


def achar_planilha(prestador, pasta_base):
    """[(convenio, [(caminho, medico_da_pasta)])] de todas as planilhas do prestador (pasta dele + PASTAS_EXTRAS)."""
    try:
        convenios = sorted(os.listdir(pasta_base))
    except OSError as e:
        raise SystemExit(f"Não consegui abrir {pasta_base}: {e}")
    nomes = [(prestador, None)] + list(PASTAS_EXTRAS.get(prestador, {}).items())
    achadas = {}
    for convenio in convenios:
        for nome, medico in nomes:
            pasta = os.path.join(pasta_base, convenio, nome)
            if not os.path.isdir(pasta):
                continue
            esperado = os.path.join(pasta, f"{nome} - {convenio}.xlsx")
            if os.path.isfile(esperado):
                achadas.setdefault(convenio, []).append((esperado, medico))
                continue
            candidatos = [f for f in os.listdir(pasta)
                          if f.lower().endswith(".xlsx") and not f.startswith("~$")
                          and (sem_acento(f).startswith(sem_acento(nome))
                               or sem_acento(f).startswith(sem_acento(NOME_ARQUIVO_ERRADO.get(nome, nome))))]
            if len(candidatos) == 1:
                achadas.setdefault(convenio, []).append((os.path.join(pasta, candidatos[0]), medico))
            elif candidatos:
                print(f"  ! {convenio}: mais de uma planilha em {pasta}, pulei: {candidatos}", file=sys.stderr)
    return sorted(achadas.items())


# Fórmulas sem valor calculado (Gustavo 26/11): planilha salva pelo openpyxl dos robôs perde o valor em cache
# das fórmulas (ex.: VALOR RECEBIDO "=N193", VALOR GLOSADO "=N193-O193") e o data_only devolve None, aí o portal
# mostrava recebido 0. Quando a célula vem None e tem fórmula, calculamos as fórmulas simples: referências de
# célula da mesma aba ($ opcional), números, + - * / e parênteses. Fórmula mais complexa: aviso no log.
# Fórmula que depende de célula vazia continua vazia (guia sem pagamento não vira glosa).
FORMULAS = {"calculadas": 0, "nao_calculadas": 0, "vazias": 0, "linhas": 0}
_RE_REF = re.compile(r"\$?([A-Z]{1,3})\$?(\d+)")
_RE_FORMULA_SIMPLES = re.compile(r"^[A-Z0-9$.+\-*/() ]+$")


def _coluna_indice(letras):
    n = 0
    for ch in letras:
        n = n * 26 + (ord(ch) - 64)
    return n - 1


class _Vazia(Exception):
    pass


class Formulas:
    """Calcula fórmula simples de uma célula usando os valores em cache (data_only) e, se a célula
    referida também for fórmula sem cache, calcula ela também (até 10 níveis)."""

    def __init__(self, valores, formulas):
        self.valores, self.formulas = valores, formulas   # listas de linhas, linha 1 da planilha = índice 0

    def _celula(self, linha, col, nivel):
        v = self.valores[linha][col] if linha < len(self.valores) and col < len(self.valores[linha]) else None
        if v is None:
            f = self.formulas[linha][col] if linha < len(self.formulas) and col < len(self.formulas[linha]) else None
            if isinstance(f, str) and f.startswith("="):
                return self.calcular(f, nivel + 1)
        return v

    def calcular(self, formula, nivel=0):
        """Valor da fórmula, ou levanta ValueError se não for das simples."""
        if nivel > 10:
            raise ValueError("referência circular ou muito longa")
        corpo = formula[1:].strip().upper()
        if not corpo or not _RE_FORMULA_SIMPLES.match(corpo):
            raise ValueError("fórmula não suportada")
        unica = _RE_REF.fullmatch(corpo)
        if unica:   # "=N193": devolve o valor como está (número, data ou texto)
            return self._celula(int(unica.group(2)) - 1, _coluna_indice(unica.group(1)), nivel)
        def troca(m):
            v = self._celula(int(m.group(2)) - 1, _coluna_indice(m.group(1)), nivel)
            if v in (None, ""):
                # célula referida vazia (ex.: glosa "=P2-Q2" de guia ainda sem pagamento): a fórmula fica vazia,
                # senão a guia que aguarda pagamento viraria glosa total
                raise _Vazia()
            if not isinstance(v, (int, float)):
                raise ValueError("referência a célula que não é número")
            return repr(float(v))
        try:
            expr = _RE_REF.sub(troca, corpo)
        except _Vazia:
            return None
        if re.search(r"[A-Z$]", expr):
            raise ValueError("fórmula não suportada")
        try:
            return round(eval(expr, {"__builtins__": {}}, {}), 2)   # só números, + - * / e parênteses
        except Exception as e:
            raise ValueError(f"não calculou ({e})")


# Códigos TUSS de consulta (tipo vazio na planilha + um destes códigos = CONSULTA).
CODIGOS_CONSULTA = {"10101012", "10101020", "10101039", "10101047", "10101055", "10101063", "10014", "00010014"}


def _tipo_base(t):
    t = sem_acento(t)
    if not t:
        return None
    if "CONSULTA" in t:
        return "CONSULTA"
    if "SADT" in t:
        return "SADT"
    if t in ("GIH", "HI", "GHI") or "HONORARIO" in t:
        return "HONORARIO"
    if "INTERNA" in t:
        return "INTERNACAO"
    return t


def completar_tipos(linhas):
    """Gustavo 09/12/2026: linha com TIPO vazio (ex.: Amil desde 08/2026, quando o robô parou de preencher) caía em
    'Outros' no resumo. Preenche, nesta ordem: o tipo das outras linhas do mesmo lote; código de consulta = CONSULTA;
    o tipo da planilha quando ela só tem um tipo (ex.: Oxigênio = SP/SADT). Sem nada disso, fica vazio."""
    por_lote, base = {}, {}
    for l in linhas:
        if l.get("tipo") not in (None, ""):
            por_lote.setdefault(l.get("lote"), {}).setdefault(l["tipo"], 0)
            por_lote[l.get("lote")][l["tipo"]] += 1
            base.setdefault(_tipo_base(l["tipo"]), l["tipo"])
    unico = next(iter(base.values())) if len(base) == 1 else None
    for l in linhas:
        if l.get("tipo") not in (None, ""):
            continue
        do_lote = por_lote.get(l.get("lote")) if l.get("lote") else None
        if do_lote:
            l["tipo"] = max(do_lote, key=do_lote.get)
        elif so_digitos(l.get("codigo")) in CODIGOS_CONSULTA:
            l["tipo"] = "CONSULTA"
        elif unico:
            l["tipo"] = unico


# Aba LANÇAMENTOS (Gustavo 10/12/2026): atendimentos que o HOSPITAL UNIMED lançou para o médico em outros convênios
# (Petrobras, Cassi, Assim, Integral, Particular), pagos pelo espelho da Unimed. Hoje na planilha UNIMED do MARCELO
# RAPOSO (depois NILTON e FERNANDO BATISTA); vale para qualquer convênio. Sem a aba = nada muda no portal.
ABA_LANCAMENTOS = "LANCAMENTOS"
CAMPOS_LANCAMENTOS = {
    "competencia": ["COMPETENCIA", "COMP"],
    "data_lancamento": ["DATA DO LANCAMENTO", "DATA LANCAMENTO"],
    "hora": ["HORA"],
    "convenio": ["CONVENIO"],
    "conta": ["CONTA HOSPITAL", "CONTA"],
    "data_entrega": ["DATA ENTREGA DA CONTA", "DATA DE ENTREGA DA CONTA"],
    "atendimento": ["ATENDIMENTO"],
    "paciente": ["PACIENTE"],
    "codigo": ["CODIGO"],
    "procedimento": ["PROCEDIMENTO"],
    "qtd": ["QTD", "QUANTIDADE"],
    "valor_lancado": ["VALOR LANCADO"],
    "valor_pago": ["VALOR PAGO"],
    "diferenca": ["DIFERENCA"],
    "espelho": ["ESPELHO"],
    "doc_espelho": ["DOC. ESPELHO", "DOC ESPELHO"],
    "data_pagamento": ["DATA PAGAMENTO", "DATA DO PAGAMENTO"],
    "status": ["STATUS"],
    "observacao": ["OBSERVACAO"],
    # fluxo do recurso (Gustavo 10/12/2026), colunas opcionais
    "recurso_data": ["DATA DO RECURSO", "DATA RECURSO"],
    "recurso_valor_pago": ["VALOR PAGO NO RECURSO", "VALOR PAGO RECURSO"],
    "recurso_data_pagamento": ["DATA PAGAMENTO RECURSO", "DATA DO PAGAMENTO DO RECURSO", "DATA PAGAMENTO DO RECURSO"],
}


def ler_lancamentos(wb):
    """Linhas da aba LANÇAMENTOS do workbook já aberto; None se a planilha não tem a aba."""
    nome = next((n for n in wb.sheetnames if sem_acento(n) == ABA_LANCAMENTOS), None)
    if nome is None:
        return None
    todas = wb[nome].iter_rows(values_only=True)
    cab = [sem_acento(c) for c in (next(todas, None) or [])]
    mapa = {}
    for campo, opcoes in CAMPOS_LANCAMENTOS.items():
        for opcao in opcoes:
            if opcao in cab:
                mapa[campo] = cab.index(opcao)
                break
    if "valor_lancado" not in mapa or not ({"competencia", "data_lancamento"} & set(mapa)):
        print(f"  ! aba {nome}: cabeçalho sem VALOR LANÇADO/COMPETÊNCIA, ignorei", file=sys.stderr)
        return None
    saida = []
    for r in todas:
        if not any(c not in (None, "") for c in r):
            continue
        pega = lambda campo: r[mapa[campo]] if campo in mapa and mapa[campo] < len(r) else None
        if pega("valor_lancado") in (None, ""):
            continue
        comp = competencia(pega("competencia")) or competencia(pega("data_lancamento"))
        linha = {campo: pega(campo) for campo in CAMPOS_LANCAMENTOS}
        linha["competencia"] = comp
        for campo in ("hora", "conta", "atendimento", "codigo", "espelho", "doc_espelho"):
            v = linha[campo]
            if isinstance(v, dt.time):
                linha[campo] = v.strftime("%H:%M")
            elif isinstance(v, dt.datetime) and campo == "espelho":
                linha[campo] = v.strftime("%m-%Y")
            else:
                linha[campo] = texto_id(v)
        saida.append({k: (valor_json(v) if not isinstance(v, str) else v.strip()) for k, v in linha.items()})
    return saida


def ler_planilha(caminho, convenio, medico_pasta=None):
    """Copia para pasta temporária e lê. Devolve (linhas, avisos, aba)."""
    temp = tempfile.mkdtemp(prefix="sync_prestador_")
    try:
        copia = os.path.join(temp, "copia.xlsx")
        shutil.copyfile(caminho, copia)  # só leitura do original
        wb = openpyxl.load_workbook(copia, read_only=True, data_only=True)
        try:
            aba, mapa, linhas_aba = None, None, None
            nomes = ["CONTROLE"] + [n for n in wb.sheetnames if n != "CONTROLE" and sem_acento(n) != ABA_LANCAMENTOS]
            lancamentos = ler_lancamentos(wb)
            for nome in nomes:
                if nome not in wb.sheetnames:
                    continue
                ws = wb[nome]
                todas = ws.iter_rows(values_only=True)
                cab = next(todas, None)
                if not cab:
                    continue
                m = mapear_cabecalho(cab)
                if all(c in m for c in OBRIGATORIOS):
                    aba, mapa, linhas_aba = nome, m, list(todas)
                    break
            if aba is None:
                return [], ["nenhuma aba com cabeçalho COMP/GUIA/VALOR FATURADO"], None, [], lancamentos
            linhas, avisos = [], []
            # Fórmulas sem valor em cache: lê as fórmulas da mesma cópia (segunda abertura, sem data_only).
            calc = None
            colunas = sorted(set(mapa.values()))
            if any(r[c] is None for r in linhas_aba for c in colunas if c < len(r)):
                wbf = openpyxl.load_workbook(copia, read_only=True, data_only=False)
                try:
                    formulas = [list(x) for x in wbf[aba].iter_rows(values_only=True)]
                finally:
                    wbf.close()
                calc = Formulas([list(cab)] + [list(x) for x in linhas_aba], formulas)
            nao_calc = []
            for n, r in enumerate(linhas_aba, start=2):
                if not any(c not in (None, "") for c in r):
                    continue
                if calc:
                    r = list(r)
                    mexeu = False
                    for c in colunas:
                        f = calc.formulas[n - 1][c] if n - 1 < len(calc.formulas) and c < len(calc.formulas[n - 1]) else None
                        if c < len(r) and r[c] is None and isinstance(f, str) and f.startswith("="):
                            try:
                                r[c] = calc.calcular(f)
                                if r[c] is None:
                                    FORMULAS["vazias"] += 1
                                    continue          # referência vazia: segue vazia, como antes
                                FORMULAS["calculadas"] += 1
                                mexeu = True
                            except ValueError as e:
                                FORMULAS["nao_calculadas"] += 1
                                nao_calc.append(f"linha {n} col {c + 1}: {f} ({e})")
                    if mexeu:
                        FORMULAS["linhas"] += 1
                pega = lambda campo: r[mapa[campo]] if campo in mapa and mapa[campo] < len(r) else None
                comp_planilha = competencia(pega("comp"))
                # A competência final sai de aplicar_competencias (data do lote);
                # aqui só garante que a linha tem COMP ou data do lote.
                comp = comp_planilha or (competencia(pega("data_lote")) if como_data(pega("data_lote")) else None)
                fat = pega("faturado")
                if comp is None:
                    avisos.append(f"linha {n}: sem competência")
                    continue
                if fat in (None, "") and isinstance(pega("recebido"), (int, float)):
                    # Willian 15/12: linha incluída pelo espelho sem valor na tabela (Unimed) só tem o recebido:
                    # faturado = recebido + glosa (antes era ignorada e o convênio sumia da Área)
                    g = pega("glosado")
                    fat = pega("recebido") + (g if isinstance(g, (int, float)) else 0)
                if fat in (None, ""):
                    avisos.append(f"linha {n}: sem valor faturado")
                    continue
                linha = {
                    "linha_planilha": n,
                    "comp_planilha": comp_planilha,
                    "convenio": convenio_da_linha(convenio, pega("matricula"), pega("lote")),
                    "operadora": pega("operadora"),
                    "comp": comp,
                    "lote": texto_id(pega("lote")),
                    "data_lote": valor_json(pega("data_lote")),
                    "tipo": pega("tipo"),
                    "paciente": pega("paciente"),
                    "carteirinha": texto_id(pega("matricula")),   # Gustavo 03/12: carteirinha do paciente em Faturas
                    "guia": texto_id(pega("guia")),
                    "senha": texto_id(pega("senha")),
                    "data": valor_json(pega("data")),
                    "grau": texto_id(pega("grau")),
                    "codigo": texto_id(pega("codigo")),
                    "procedimento": pega("procedimento"),
                    "qtd": pega("qtd"),
                    "faturado": fat,
                    "recebido": pega("recebido"),
                    "glosado": pega("glosado"),
                    "data_pagamento": valor_json(pega("data_pagamento")),
                    "status": pega("status"),
                    "motivo_glosa": pega("motivo_glosa"),
                    # coluna MÉDICO da planilha; sem ela, o médico da pasta (PASTAS_EXTRAS)
                    "medico": (str(pega("medico")).strip() if pega("medico") not in (None, "") else None) or medico_pasta,
                    # sem a coluna, o portal calcula pela regra do convênio
                    "previsao_pagamento": valor_json(pega("previsao_pagamento")),
                    "status_inicial": pega("status_inicial"),
                    "data_pagamento_inicial": valor_json(pega("data_pagamento_inicial")),
                    "resposta_operadora": pega("resposta_operadora"),
                    "justificativa": pega("justificativa"),
                    "observacao": pega("observacao") if sem_acento(pega("status")).startswith(STATUS_COM_OBSERVACAO)
                                  and not obs_interna(pega("observacao")) else None,
                }
                # Datas que vieram como texto ficam como texto; o portal entende DD/MM/AAAA.
                linhas.append({k: (valor_json(v) if not isinstance(v, str) else v.strip()) for k, v in linha.items()})
            if nao_calc:
                print(f"  ! {os.path.basename(caminho)}: {len(nao_calc)} fórmulas sem valor calculado que não deu para calcular"
                      f" (ficaram vazias): " + "; ".join(nao_calc[:5]) + (" ..." if len(nao_calc) > 5 else ""), file=sys.stderr)
            pasta_prest = sem_acento(os.path.basename(os.path.dirname(caminho)))
            conv_sa = sem_acento(convenio)
            completar_tipos(linhas)
            detalhe = aplicar_competencias(linhas, convenio, planilha_antes="INTEGRADA" in sem_acento(caminho),
                                           planilha_sempre=any(n in sem_acento(caminho).upper() for n in PLANILHA_MANDA_PRESTADORES)
                                           or (conv_sa, pasta_prest) in PLANILHA_MANDA_CONVENIO_PRESTADOR,
                                           dia01_real=(conv_sa, pasta_prest) in DIA_01_REAL_CONVENIO_PRESTADOR)
            if (conv_sa, pasta_prest) in PREVISAO_MANDA_CONVENIO_PRESTADOR or conv_sa.upper() in PREVISAO_MANDA_CONVENIOS:
                competencia_pela_previsao(linhas)
            if pasta_prest in COMP_REALIZACAO_PRESTADORES:
                competencia_pela_realizacao(linhas)
            return linhas, avisos, aba, detalhe, lancamentos
        finally:
            wb.close()
    finally:
        shutil.rmtree(temp, ignore_errors=True)



# SulAmérica (Willian 23/11): previsão de pagamento pelo CRONOGRAMA DE ENTREGAS E PAGAMENTOS da circular da SulAmérica
# (um PDF por prestador em FATURAMENTO\SULAMERICA\Cronograma de envio). Cada linha: datas de entrega -> data de
# pagamento; a de "SADT e Internação" vale para SADT, as outras para Consulta e Honorário.
PASTA_CRONOGRAMA_SUL = "//faturasmed/Documents/FATURAMENTO/SULAMERICA/Cronograma de envio"
_CRON_SUL = None


def _cronograma_sul():
    global _CRON_SUL
    if _CRON_SUL is not None:
        return _CRON_SUL
    _CRON_SUL = {}
    try:
        import glob
        import pdfplumber
    except Exception:
        return _CRON_SUL
    for f in glob.glob(os.path.join(PASTA_CRONOGRAMA_SUL, "*Cronog*.pdf")):
        nome = sem_acento(os.path.basename(f).split(" - Cir")[0])
        try:
            txt = "\n".join(pg.extract_text() or "" for pg in pdfplumber.open(f).pages)
        except Exception:
            continue
        janelas = []
        so_sadt = "CONSULTA E HONOR" not in sem_acento(txt)   # circular "S" (SADT): todas as linhas são de SADT
        for ln in txt.split("\n"):
            ds = re.findall(r"(\d{2})/(\d{2})/(\d{4})", ln)
            if len(ds) < 2:
                continue
            try:
                datas = [dt.date(int(a), int(m), int(d)) for d, m, a in ds if int(a) >= 2020]   # a circular tem "19/01/0202" (erro de digitação)
            except ValueError:
                continue
            tipo = "SADT" if (so_sadt or "SADT" in sem_acento(ln)) else "CONSULTA"
            janelas.append((tipo, datas[:-1], datas[-1]))
        _CRON_SUL[nome] = janelas
    return _CRON_SUL


def previsao_sulamerica(prestador, tipo, data_lote):
    """Data de pagamento pelo cronograma da SulAmérica (None se o prestador/data não estiver no cronograma)."""
    d = data_lote if isinstance(data_lote, dt.date) else None
    if d is None:
        try:
            d = dt.date.fromisoformat(str(data_lote)[:10])
        except Exception:
            return None
    janelas = _cronograma_sul().get(sem_acento(prestador)) or []
    alvo = "SADT" if "SADT" in sem_acento(tipo or "") else "CONSULTA"
    cand = sorted((j for j in janelas if j[0] == alvo), key=lambda j: min(j[1]))
    for _, entregas, pag in cand:            # entregue numa das datas da janela -> esse pagamento
        if d in entregas:
            return pag.isoformat()
    for _, entregas, pag in cand:            # dentro do intervalo da janela
        if min(entregas) <= d <= max(entregas):
            return pag.isoformat()
    return None                              # fora do cronograma (antes da circular, por ex.): sem data


def ler_respostas_recurso(pasta_planilha):
    """{(lote, guia, data, código): [recursado, acatado, data do recurso, protocolo do recurso]} das
    respostas de recurso (XML) da pasta Demonstrativos/Recursos ao lado da planilha. O mesmo protocolo
    de recurso (7...) vem em vários arquivos (um por data de pagamento) e o portal vai completando a
    resposta: por protocolo vale o maior valor de cada item; protocolos diferentes somam (a data e o
    protocolo ficam os do recurso mais recente). Lote = protocolo do lote sem o 340/341.
    Data do recurso = <dataRecurso> do reciboGlosa (dia em que o recurso foi enviado)."""
    import xml.etree.ElementTree as ET
    pasta = os.path.join(pasta_planilha, "Demonstrativos", "Recursos")
    try:
        nomes = sorted(n for n in os.listdir(pasta) if n.lower().endswith(".xml"))
    except OSError:
        return {}
    ns = "{http://www.ans.gov.br/padroes/tiss/schemas}"
    por_protocolo = {}
    for nome in nomes:
        m = re.search(r"_RECURSO_(\d+)_", nome)
        if not m:
            continue
        try:
            raiz = ET.parse(os.path.join(pasta, nome)).getroot()
        except Exception as e:
            print(f"  ! recurso {nome}: não consegui ler ({e})", file=sys.stderr)
            continue
        do_arquivo = {}
        for rg in raiz.iter(ns + "reciboGlosa"):
            prot = so_digitos(rg.findtext(ns + "numeroProtocolo"))
            lote = prot[3:] if len(prot) > 9 and prot[:3] in ("340", "341") else prot
            data_rec = (rg.findtext(ns + "dataRecurso") or "")[:10]
            for it in rg.iter(ns + "respostaGuiaItens"):
                k = (lote, so_digitos(it.findtext(ns + "numeroGuiaPrestador")), (it.findtext(ns + "dataRealizacao") or "")[:10],
                     so_digitos(it.findtext(ns + "procRecurso/" + ns + "codigoProcedimento")))
                num = lambda t: float(str(it.findtext(ns + t) or "0").replace(",", ".") or 0)
                x = do_arquivo.setdefault(k, [0.0, 0.0, data_rec])
                x[0] += num("valorRecursado")
                x[1] += num("valorAcatadado")   # (sic) nome do campo no XML do Bradesco
        prot_itens = por_protocolo.setdefault(m.group(1), {})
        for k, (rv, ac, dr) in do_arquivo.items():
            x = prot_itens.setdefault(k, [0.0, 0.0, dr])
            x[0], x[1], x[2] = max(x[0], rv), max(x[1], ac), max(x[2], dr)
    return juntar_recursos(por_protocolo)


def juntar_recursos(por_protocolo, itens=None):
    """Soma os itens de protocolos de recurso diferentes: recursado e acatado somam; data e protocolo
    ficam os do recurso mais recente. Devolve {chave: [recursado, acatado, data, protocolo]}."""
    itens = {} if itens is None else itens
    for prot, prot_itens in por_protocolo.items():
        for k, v in prot_itens.items():
            rv, ac, dr = v[0], v[1], v[2]
            pr = v[3] if len(v) > 3 else prot
            x = itens.setdefault(k, [0.0, 0.0, "", ""])
            x[0] += rv
            x[1] += ac
            if (dr or "") >= x[2]:
                x[2], x[3] = dr or "", pr
    return itens


def marcar_recursos(linhas, itens):
    """Põe recurso_recursado / recurso_acatado nas linhas que casam com um item respondido.
    Mais de uma linha com a mesma chave: o acatado vai enchendo as linhas na ordem (até o faturado)."""
    if not itens:
        return 0
    por_chave = {}
    for l in linhas:
        k = (so_digitos(l.get("lote")), so_digitos(l.get("guia")), str(l.get("data") or "")[:10], so_digitos(l.get("codigo")))
        if k in itens:
            por_chave.setdefault(k, []).append(l)
    for k, ls in por_chave.items():
        recursado, acatado, data_rec, protocolo = itens[k]
        for i, l in enumerate(ls):
            ultimo = i == len(ls) - 1
            fat = float(l["faturado"]) if isinstance(l["faturado"], (int, float)) else 0.0
            r = recursado if ultimo else min(recursado, fat)
            a = acatado if ultimo else min(acatado, fat)
            l["recurso_recursado"], l["recurso_acatado"] = round(r, 2), round(a, 2)
            l["recurso_data"], l["recurso_protocolo"] = data_rec or None, protocolo or None
            recursado, acatado = recursado - r, acatado - a
    return sum(len(ls) for ls in por_chave.values())


# Chamados do Bradesco (Willian 26-27/11/2026): lote com prazo de pagamento vencido e paciente sem
# pagamento -> chamado aberto no portal Bradesco Referenciado. Quem abre grava em
# <CONVÊNIO>\<PRESTADOR>\CHAMADOS BRADESCO.json: {"<lote>": {"chamado", "aberto_em", "protocolo_bradesco",
# "guias_pendentes", "pacientes", "situacao"}}. Vai no pacote da planilha BRADESCO; o portal mostra o lote
# como "Chamado aberto nº ..." (laranja) enquanto houver valor aguardando.
ARQUIVO_CHAMADOS = "CHAMADOS BRADESCO.json"


def ler_chamados(caminhos):
    """Lista de chamados das pastas das planilhas; None se algum arquivo não deu para ler (o portal mantém os de antes)."""
    chamados = {}
    for pasta in dict.fromkeys(os.path.dirname(c) for c, _ in caminhos):
        # Gustavo 09/12/2026: chamado vale para qualquer convênio (ex.: SulAmérica da OXIGENIO) -> CHAMADOS.json
        arq = next((os.path.join(pasta, n) for n in (ARQUIVO_CHAMADOS, "CHAMADOS.json")
                    if os.path.isfile(os.path.join(pasta, n))), None)
        if not arq:
            continue
        try:
            with open(arq, encoding="utf-8-sig") as f:
                dados = json.load(f)
        except (OSError, ValueError) as e:
            print(f"  ! não consegui ler {arq} ({e}): os chamados do portal ficam como estavam", file=sys.stderr)
            return None
        for lote, c in (dados or {}).items():
            if not isinstance(c, dict) or not c.get("chamado"):
                continue
            chamados[str(lote).strip()] = {
                "lote": str(lote).strip(), "chamado": str(c.get("chamado")).strip(),
                "aberto_em": c.get("aberto_em"), "protocolo": c.get("protocolo_bradesco"),
                "guias_pendentes": [str(g).strip() for g in (c.get("guias_pendentes") or []) if str(g).strip()],
                "situacao": c.get("situacao"),
            }
    return list(chamados.values())


class Portal:
    """Conversa com o portal: sessão da equipe (cookie) ou token."""

    def __init__(self, url, token=None):
        self.url = url.rstrip("/")
        self.token = token
        self.abridor = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def _post(self, caminho, corpo):
        cab = {"Content-Type": "application/json"}
        if self.token:
            cab["X-Sync-Token"] = self.token
        req = urllib.request.Request(self.url + caminho, data=json.dumps(corpo, ensure_ascii=False).encode("utf-8"),
                                     method="POST", headers=cab)
        try:
            with self.abridor.open(req, timeout=180) as r:
                return json.loads(r.read().decode("utf-8") or "{}")
        except urllib.error.HTTPError as e:
            texto = e.read().decode("utf-8", "replace")
            try:
                texto = json.loads(texto).get("erro", texto)
            except ValueError:
                pass
            raise RuntimeError(f"HTTP {e.code}: {texto}")

    def entrar(self, login, senha):
        r = self._post("/api/auth?acao=entrar", {"login": login, "senha": senha, "perfil": "faturas"})
        u = r.get("usuario") or {}
        if u.get("perfil") != "faturas":
            raise RuntimeError("o usuário não é da equipe Faturas Med")
        return u

    def sair(self):
        try:
            self._post("/api/auth?acao=sair", {})
        except Exception:
            pass

    LIMITE_PARTE = 2_500_000   # bytes de JSON por requisição (a Vercel aceita 4,5 MB)
    LINHAS_PARTE = 15000

    def sincronizar(self, pacote):
        """Manda o pacote; se for grande, em partes (o portal só troca tudo na última)."""
        corpo = json.dumps(pacote, ensure_ascii=False).encode("utf-8")
        linhas = pacote["linhas"]
        n = max(-(-len(corpo) // self.LIMITE_PARTE), -(-len(linhas) // self.LINHAS_PARTE), 1)
        if n == 1:
            return self._post("/api/sync", pacote)
        envio = "sync-" + dt.datetime.now().strftime("%Y%m%d%H%M%S") + "-" + os.urandom(4).hex()
        tamanho = -(-len(linhas) // n)
        resposta = None
        for i in range(n):
            parte = dict(pacote, linhas=linhas[i * tamanho:(i + 1) * tamanho], envio=envio, parte=i + 1, partes=n)
            resposta = self._post("/api/sync", parte)
        resposta["partes"] = n
        return resposta


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="Sincroniza as planilhas de controle com o portal do prestador.")
    ap.add_argument("--url", default=os.environ.get("PORTAL_URL"), help="endereço do portal (ex.: http://localhost:3000)")
    ap.add_argument("--login", default=os.environ.get("FATURAS_SYNC_LOGIN"), help="usuário da EQUIPE Faturas Med (senha: FATURAS_SYNC_SENHA ou pergunta)")
    ap.add_argument("--token", default=os.environ.get("SYNC_TOKEN"), help="SYNC_TOKEN do portal (alternativa ao --login)")
    ap.add_argument("--json", metavar="SAIDA", help="só grava o JSON normalizado neste arquivo (não envia)")
    ap.add_argument("--pasta", default=os.environ.get("CONTROLE_PAGAMENTO", PASTA_BASE), help="pasta CONTROLE DE PAGAMENTO")
    ap.add_argument("--prestador", action="append", help="sincroniza só este prestador (pode repetir)")
    ap.add_argument("--detalhe", action="store_true", help="mostra as datas de envio de cada mês e a competência de cada grupo")
    a = ap.parse_args()
    if not a.json and (not a.url or not (a.login or a.token)):
        ap.error("informe --url e --login (ou --token), ou use --json")

    portal = None
    if not a.json:
        portal = Portal(a.url, None if a.login else a.token)
        if a.login:
            senha = os.environ.get("FATURAS_SYNC_SENHA") or getpass.getpass(f"Senha de {a.login} no portal: ")
            try:
                u = portal.entrar(a.login, senha)
            except Exception as e:
                raise SystemExit(f"Não consegui entrar no portal como {a.login}: {e}")
            print(f"Entrou no portal como {u.get('nome')} (equipe).")

    prestadores = [p.upper() for p in (a.prestador or PRESTADORES)]
    pacotes, falhas = [], 0
    for prestador in prestadores:
        print(f"== {prestador}")
        for convenio, caminhos in achar_planilha(prestador, a.pasta):
            linhas, avisos, detalhe, abas, modificado, erro = [], [], [], [], None, False
            lancamentos = None   # aba LANÇAMENTOS (None = nenhuma planilha do convênio tem a aba)
            for caminho, medico_pasta in caminhos:
                try:
                    l1, a1, aba1, d1, lanc1 = ler_planilha(caminho, convenio, medico_pasta or EXECUTANTE_PADRAO.get(prestador))
                except Exception as e:  # planilha aberta/corrompida: segue com as outras
                    print(f"  ! {convenio}: não consegui ler {os.path.basename(caminho)} ({e})", file=sys.stderr)
                    erro = True
                    break
                suf = SUFIXO_CONVENIO_PASTA.get((prestador, medico_pasta or ""))
                if suf:   # Willian 15/12: PF dentro da HS separado ("BRADESCO SAÚDE PF")
                    for l in l1:
                        l["convenio"] = f"{l['convenio']}{suf}"
                for l in l1:   # Willian 02/12: médico por guia (sync/medico_por_guia.json) manda sobre a planilha
                    med = MEDICO_POR_GUIA.get(prestador, {}).get(str(l.get("guia") or ""))
                    if med:
                        l["medico"] = med
                linhas += l1; avisos += a1; detalhe += d1
                if lanc1 is not None:
                    lancamentos = (lancamentos or []) + lanc1
                if aba1: abas.append(aba1)
                m = dt.datetime.fromtimestamp(os.path.getmtime(caminho)).astimezone().isoformat()
                modificado = max(modificado or m, m)
            if prestador in RECURSOS_XML and sem_acento(convenio) == "BRADESCO" and not erro:
                itens = {}
                for caminho, _ in caminhos:
                    juntar_recursos({"": ler_respostas_recurso(os.path.dirname(caminho))}, itens)
                n = marcar_recursos(linhas, itens)
                print(f"    recursos (XML): {len(itens)} itens respondidos, {n} linhas casadas")
            if sem_acento(convenio).startswith("SULAMERICA"):
                for l in linhas:
                    if not l.get("previsao_pagamento"):
                        l["previsao_pagamento"] = previsao_sulamerica(prestador, l.get("tipo"), l.get("data_lote"))
            if prestador in UNIMED_SEPARADA and sem_acento(convenio).upper() == "UNIMED":
                for l in linhas:
                    l["convenio"] = unimed_da_linha(l.get("operadora"))
            for origem, filtro, suf_rep in REPASSE_DE_OUTRO.get(prestador, []):   # Willian 16/12 (Rafael x Angiomed)
                if erro:
                    break
                for conv_o, cam_o in achar_planilha(origem, a.pasta):
                    if sem_acento(conv_o) != sem_acento(convenio):
                        continue
                    for caminho_o, med_o in cam_o:
                        try:
                            lo, ao, abao, do_, _ = ler_planilha(caminho_o, conv_o, med_o or EXECUTANTE_PADRAO.get(origem))
                        except Exception as e:
                            print(f"  ! {convenio}: não consegui ler {os.path.basename(caminho_o)} ({e})", file=sys.stderr)
                            erro = True
                            break
                        for l in lo:   # médico por guia (medico_por_guia.json) do prestador de origem
                            med = MEDICO_POR_GUIA.get(origem, {}).get(str(l.get("guia") or ""))
                            if med:
                                l["medico"] = med
                        lo = [l for l in lo if sem_acento(filtro) in sem_acento(str(l.get("medico") or "")).upper()]
                        for l in lo:
                            l["convenio"] = f"{l['convenio']}{suf_rep}"
                        print(f"    + {len(lo)} linhas de {origem} ({filtro}) como repasse")
                        linhas += lo
                        m = dt.datetime.fromtimestamp(os.path.getmtime(caminho_o)).astimezone().isoformat()
                        modificado = max(modificado or m, m)
            if erro:  # não manda metade: o portal trocaria tudo do convênio pelo que leu
                falhas += 1
                continue
            aba = "+".join(abas) if len(abas) > 1 else (abas[0] if abas else None)
            pacote = {"prestador": prestador, "convenio": convenio,
                      "arquivo": " + ".join(os.path.basename(c) for c, _ in caminhos),
                      "arquivo_modificado": modificado, "linhas": linhas,
                      "competencias_por_envio": detalhe}
            if lancamentos is not None:
                pacote["lancamentos"] = lancamentos
                print(f"    lançamentos: {len(lancamentos)} linhas (aba LANÇAMENTOS), lançado "
                      f"{sum(float(x['valor_lancado']) for x in lancamentos if isinstance(x['valor_lancado'], (int, float))):,.2f}")
            if True:  # chamados de qualquer convênio (Gustavo 09/12/2026)
                chamados = ler_chamados(caminhos)
                if chamados is not None:
                    pacote["chamados"] = chamados
                    if chamados:
                        print(f"    chamados: {len(chamados)} lotes com chamado aberto")
            total = round(sum(float(l["faturado"]) for l in linhas if isinstance(l["faturado"], (int, float))), 2)
            print(f"  {convenio:<12} aba {aba or '-':<9} {len(linhas):>5} linhas  faturado {total:>12,.2f}"
                  + (f"  ({len(avisos)} ignoradas)" if avisos else ""))
            if a.detalhe:
                for m in detalhe:
                    grupos = "  |  ".join(f"{', '.join(x[8:10] + '/' + x[5:7] for x in g)} -> {c[5:7]}/{c[:4]}" for g, c in m["grupos"])
                    print(f"      envios {m['mes'][5:7]}/{m['mes'][:4]}: {grupos}   ({m['motivo']})")
            mudou = [l for l in linhas if l["comp_planilha"] and l["comp"] != l["comp_planilha"]]
            sem_data = sum(1 for l in linhas if not l.get("data_lote"))
            sem_comp = sum(1 for l in linhas if not l["comp_planilha"])
            if PLANILHA_MANDA:
                print(f"    competência: coluna COMP da planilha" + (f" ({sem_comp} linhas sem COMP calculadas pela data do lote)" if sem_comp else ""))
            else:
                print(f"    competência pela data do lote: {len(mudou)} de {len(linhas)} linhas mudaram em relação à coluna COMP"
                      + (f" ({sem_data} sem data do lote: ficou a COMP)" if sem_data else ""))
            subconv = sorted({l["convenio"] for l in linhas} - {convenio})
            for sc in subconv:
                sl = [l for l in linhas if l["convenio"] == sc]
                sm = sum(1 for l in sl if l["comp_planilha"] and l["comp"] != l["comp_planilha"])
                print(f"    {sc:<20} {len(sl):>5} linhas  faturado {sum(float(l['faturado']) for l in sl):>12,.2f}  ({sm} mudaram de competência)")
            if not linhas and aba:
                print(f"    (aba {aba} só tem o cabeçalho: nenhuma linha lançada)")
            if a.json:
                pacotes.append(pacote)
                continue
            if aba is None:
                print(f"  ! {convenio}: {avisos[0]} — não enviei para não apagar o que já está no portal", file=sys.stderr)
                falhas += 1
                continue
            try:
                r = portal.sincronizar(pacote)
                print(f"    -> portal: {r.get('linhas')} linhas gravadas" + (f" (em {r.get('partes')} partes)" if r.get("partes") else "") + (f", {r.get('ignoradas')} ignoradas" if r.get("ignoradas") else "")
                      + (f", {r.get('chamados')} chamados" if r.get("chamados") else "")
                      + (f", {r.get('lancamentos')} lançamentos" if r.get("lancamentos") is not None else ""))
            except Exception as e:
                print(f"  ! {convenio}: envio falhou: {e}", file=sys.stderr)
                falhas += 1
    if FORMULAS["calculadas"] or FORMULAS["nao_calculadas"]:
        print(f"Fórmulas sem valor calculado na planilha: {FORMULAS['calculadas']} células calculadas pelo sync"
              f" ({FORMULAS['linhas']} linhas), {FORMULAS['nao_calculadas']} não calculadas (aviso acima).")
    if a.json:
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump(pacotes, f, ensure_ascii=False, indent=1)
        print(f"JSON gravado em {a.json}")
    if portal and a.login:
        portal.sair()
    sys.exit(1 if falhas else 0)


if __name__ == "__main__":
    main()
