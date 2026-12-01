#!/usr/bin/env python3
"""Importa os RELATÓRIOS DE REPASSE (PDF) para a aba Repasses da Área do Prestador.

Onde os geradores salvam (01/12/2026):
  REPASSE INSTRUMENTADOR (repasse_instr_*.py, analises/repasse_instr_vinicius.py ...):
      C:\\FaturasMed\\coordenador\\relatorios\\MM-AAAA REPASSE INSTRUMENTAÇÃO - DR <MÉDICO>.pdf
      C:\\FaturasMed\\coordenador\\relatorios\\repasse_clayton\\MM.AAAA REPASSE INSTRUMENTADOR DR CLAYTON.pdf
      -> prestador = o médico do nome do arquivo; tipo "Repasse instrumentador"
  REPASSE AZUL (PROGRAMAS\\REPASSE AZUL\\repasse_azul.py):
      \\\\faturasmed\\Documents\\PROCESSOS GUSTAVO\\PROGRAMAS\\REPASSE AZUL\\saida\\MM.AAAA\\MM.AAAA REPASSE DR(A) <MÉDICO> - AZUL OFTALMOLOGIA.pdf
      -> prestador AZUL OFTALMOLOGIA, médico = <MÉDICO>; tipo "Repasse honorário"
  (as versões parciais "... - SULAMERICA.pdf" e as cópias antigas em relatorios\\ ficam de fora)

Competência = MM/AAAA do nome do arquivo. Já anexado (mesmo prestador + mesmo nome) não
entra de novo; se o PDF mudou (versão nova, conferido pelo MD5 guardado em
sync/local/repasses_enviados.json) sobe o novo e exclui o anterior.

Uso:
  python sync/importar_repasses.py --url https://<portal> --login <usuario.equipe>   (senha: FATURAS_SYNC_SENHA)
  python sync/importar_repasses.py --so-listar
  python sync/importar_repasses.py --incluir "C:\\...\\08-2026 REPASSE INSTRUMENTAÇÃO - DR ADRIANO LIMA.pdf" --url ... --login ...
Variáveis: PORTAL_URL, FATURAS_SYNC_LOGIN, FATURAS_SYNC_SENHA.
"""

import argparse
import datetime as dt
import getpass
import glob
import hashlib
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from importar_capas import Portal, sem_acento, LIMITE_PDF  # noqa: E402

PASTAS_INSTR = [r"C:\FaturasMed\coordenador\relatorios", r"C:\FaturasMed\coordenador\relatorios\repasse_clayton"]
PASTA_AZUL = r"\\faturasmed\Documents\PROCESSOS GUSTAVO\PROGRAMAS\REPASSE AZUL\saida"
ESTADO = os.path.join(os.path.dirname(os.path.abspath(__file__)), "local", "repasses_enviados.json")

RE_INSTR = re.compile(r"^(\d{2})[-.](\d{4}) REPASSE INSTRUMENTA\w+ (?:- )?DRA? (.+?)\.pdf$", re.I)
RE_AZUL = re.compile(r"^(\d{2})[-.](\d{4}) REPASSE DRA? (.+?) - AZUL OFTALMOLOGIA\.pdf$", re.I)


def md5(caminho):
    with open(caminho, "rb") as f:
        return hashlib.md5(f.read()).hexdigest()


def classificar(caminho, azul):
    nome = os.path.basename(caminho)
    m = RE_AZUL.match(sem_acento(nome)) if azul else None
    if m:
        return {"prestador": "AZUL OFTALMOLOGIA", "medico": m.group(3).strip(), "tipo": "Repasse honorário",
                "competencia": f"{m.group(2)}-{m.group(1)}"}
    m = RE_INSTR.match(sem_acento(nome))
    if m:
        return {"prestador": m.group(3).strip(), "medico": "", "tipo": "Repasse instrumentador",
                "competencia": f"{m.group(2)}-{m.group(1)}"}
    return None


def achados(extras):
    vistos = []
    for p in PASTAS_INSTR:   # aqui só instrumentador (as cópias da Azul em relatorios\ são antigas)
        vistos += [(x, False) for x in sorted(glob.glob(os.path.join(p, "*.pdf")))]
    vistos += [(x, True) for x in sorted(glob.glob(os.path.join(PASTA_AZUL, "*", "*.pdf")))]
    vistos += [(x, True) for x in (extras or [])]
    for caminho, azul in vistos:
        c = classificar(caminho, azul)
        if c:
            c.update(caminho=caminho, nome=os.path.basename(caminho))
            yield c


def achar(nome, prestadores):
    """'CLAYTON' -> CLAYTON CESAR; 'MARCELO SOARES NEVES' -> igual. Só aceita se for um só."""
    alvo = sem_acento(nome).split()
    cand = [p for p in prestadores if all(t in sem_acento(p["nome"]).split() for t in alvo)]
    if len(cand) != 1:
        cand = [p for p in prestadores if sem_acento(p["nome"]).split()[:1] == alvo[:1]]
    return cand[0] if len(cand) == 1 else None


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="Anexa os relatórios de repasse no portal do prestador.")
    ap.add_argument("--url", default=os.environ.get("PORTAL_URL", "http://localhost:3000"))
    ap.add_argument("--login", default=os.environ.get("FATURAS_SYNC_LOGIN"))
    ap.add_argument("--incluir", action="append", help="PDF extra (repasse antigo fora das pastas)")
    ap.add_argument("--so-listar", action="store_true")
    a = ap.parse_args()

    fila = list(achados(a.incluir))
    print(f"{len(fila)} repasse(s) encontrados")
    if a.so_listar:
        for c in fila:
            print(f"  {c['prestador']:<22} {c['medico']:<18} {c['competencia']}  {c['tipo']:<24} {c['nome']}")
        return

    if not a.login:
        raise SystemExit("Informe --login (usuário da equipe) ou FATURAS_SYNC_LOGIN.")
    portal = Portal(a.url)
    senha = os.environ.get("FATURAS_SYNC_SENHA") or getpass.getpass(f"Senha de {a.login}: ")
    u = portal.entrar(a.login, senha)
    print(f"Entrou no portal como {u.get('nome')} (equipe).")
    prestadores = [p for p in portal.dados()["prestadores"] if p["ativo"]]
    ativos = {}
    for d in portal._req("/api/documentos?acao=lista&categoria=repasse")["documentos"]:
        ativos.setdefault((d["prestador_id"], d["nome_original"]), []).append(d)
    try:
        estado = json.load(open(ESTADO, encoding="utf-8"))
    except (OSError, ValueError):
        estado = {}

    enviados = iguais = falhas = 0
    for c in fila:
        p = achar(c["prestador"], prestadores)
        if not p:
            print(f"  ? {c['nome']}: prestador \"{c['prestador']}\" não achado no portal, pulei")
            falhas += 1
            continue
        chave_estado = f"{p['id']}|{c['nome']}"
        h = md5(c["caminho"])
        antigos = ativos.get((p["id"], c["nome"]), [])
        if antigos and (estado.get(chave_estado) == h or
                        (chave_estado not in estado and all(d["tamanho"] == os.path.getsize(c["caminho"]) for d in antigos))):
            estado[chave_estado] = h
            iguais += 1
            continue
        if os.path.getsize(c["caminho"]) > LIMITE_PDF:
            print(f"  ! {c['nome']}: maior que 4 MB, pulei")
            falhas += 1
            continue
        meta = {"categoria": "repasse", "prestador_id": p["id"], "competencia": c["competencia"], "tipo": c["tipo"],
                "medico": c["medico"], "nome": c["nome"],
                "data_envio": dt.date.fromtimestamp(os.path.getmtime(c["caminho"])).isoformat()}
        try:
            portal.enviar(meta, c["caminho"])          # primeiro sobe o novo; só depois exclui o anterior
            for d in antigos:
                portal._req(f"/api/documentos?id={d['id']}", metodo="DELETE")
            estado[chave_estado] = h
            enviados += 1
            print(f"  {p['nome']:<22} {c['medico']:<18} {c['competencia']}  {c['tipo']:<24} {c['nome']}  -> "
                  + (f"SUBSTITUÍDO ({len(antigos)} anterior excluído)" if antigos else "anexado"))
        except Exception as e:
            print(f"  ! {c['nome']}: falhou: {e}")
            falhas += 1
    os.makedirs(os.path.dirname(ESTADO), exist_ok=True)
    json.dump(estado, open(ESTADO, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"\nAnexados/substituídos: {enviados}. Já estavam: {iguais}. Pulados/falhas: {falhas}.")


if __name__ == "__main__":
    main()
