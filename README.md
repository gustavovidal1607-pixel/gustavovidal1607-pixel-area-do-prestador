# Área do Prestador · Faturas Med

Sistema **separado** do Envio de Guias: cada prestador cliente da Faturas Med (médico ou clínica) entra com login e senha próprios e acompanha **só o próprio** faturamento. A equipe Faturas Med administra prestadores, acessos, protocolos e repasses.

Entrada: pelo site institucional, **Acessar sistema → Área do Prestador**, que abre este sistema (tela de login própria).

## Perfis

**Equipe (FaturasMed)**
- **Prestadores** — cadastro (o nome tem que ser igual ao da pasta em `\\faturasmed\Documents\CONTROLE DE PAGAMENTO\<CONVÊNIO>\<PRESTADOR>`), situação da sincronização por convênio, envio de **protocolos** (convênio, competência, número, data de envio, previsão de pagamento, observação) e **documentos de repasse** (competência, tipo, observação). A lista "Documentos enviados" saiu da equipe em 09/12/2026 (Gustavo): os documentos ficam só no portal de cada prestador (`/api/documentos` continua com editar/excluir para uso futuro).
- **Prestadores ativos** — quem já tem acesso (prestador ativo + login de prestador ativo) e quem falta liberar (cadastro + lista `PRESTADORES` do `sync/sincronizar.py`, lido pelo servidor via `includeFiles` no vercel.json), login, último acesso (horário de Brasília), nº de entradas (colunas `usuarios.ultimo_acesso` / `total_acessos`, gravadas a cada login desde 09/12/2026) e última sincronização.
- **Acessos** — criar, redefinir senha e desativar usuários da equipe e dos prestadores; ao criar, mostra login, senha e link para copiar.

**Prestador** (vê só o que é dele; pela API outro prestador recebe 403/404)
- **Painel** — filtros de competência e convênio; Faturado, Recebido, Glosado, A receber e % de glosa; gráfico mês a mês; tabela por convênio. Sem lista de próximos pagamentos.
- **Faturas** — lotes da competência com as guias (paciente, guia, data, código, procedimento, faturado, recebido, glosado, situação, motivo da glosa). Lote ainda não pago mostra a previsão de pagamento.

**Personalização por prestador** (Gustavo 27/11/2026: cada prestador do jeito dele) — `PERSONALIZACAO` em `api/_lib.js`, por nome do cadastro; vai para o front em `opcoes` (sessão e lista de prestadores) e cada comportamento só liga com a opção. Quem não está no mapa fica como antes. Hoje só a **INTEGRADA INFANTIL** (todas as opções):
- `lotesFechados` — em Faturas cada lote aparece **fechado** com faturado, pago, glosado (se houver) e aguardando, e abre ao clicar; com busca os lotes abrem sozinhos.
- `atencaoEmAnalise` — STATUS **ATENÇÃO** = selo "Glosado - Em análise para recurso" e filtro "Em análise p/ recurso" (nas contas continua glosado).
- `acatadoComoAcatado` — STATUS ACATADO = selo "Acatado".
- `historicoGuia` — coluna Situação com o **histórico da guia**: selo da situação atual (Recurso em análise / negado / recebido / aceito em parte…) e etapas com as datas que existirem: pago, glosado (valor, data, motivo), recursado (valor, data, protocolo), resposta (recebido com valor e data, negado com data, resposta do convênio).
- `seloLoteRecurso` — selo do lote, por prioridade: Aguardando > "Recursado dia dd/mm/aaaa" > "Glosa em análise para recurso" > "Pago - recurso recebido" / "Recurso recebido parcial" / "Recurso negado" > "Glosa aceita - Acatado" > Pago.
- `cartoesRecursoClicaveis` — na aba Recursos os cartões dos totais filtram a lista (como os cartões da aba Lotes Bradesco): clicar filtra, clicar de novo ou em Recursado limpa.
- `lotesTabela` (OXIGENIO, Gustavo 09/12) — em Faturas cada **lote é uma linha fechada** (convênio, lote/protocolo, envio, competência, tipo, guias, faturado, recebido, glosado, situação); clicar abre logo abaixo as guias (paciente, guia, senha, data, código, procedimento, qtd, valores, situação), clicar de novo fecha. Linha sem nº de lote (Petrobras) separa pela data do lote. Coluna `senha` (SENHA da planilha) gravada pelo sync desde 09/12.
- `statusPlanilha` (OXIGENIO e FACIAL CARE, Gustavo 09/12) — **o STATUS da planilha manda** na situação da guia e do lote (não a situação calculada pelos valores): RECEBIDO/PAGO = Pago; FATURADO/ENVIADO/AGUARDANDO = Aguardando pagamento (com chamado = selo do chamado); AGUARDANDO REPASSE = Aguardando repasse; RECURSADO (DIA dd/mm/aaaa) = Recursado (roxo); ACATADO = Acatado (cinza); ATENÇÃO/RECURSO PRONTO = Glosa em análise; RECURSO RECEBIDO / RECURSO NEGADO / PARCIAL / GLOSADO = idem; STATUS vazio ou desconhecido = situação calculada. O lote mostra a composição em selos, nesta ordem: "Pago em dd/mm/aaaa" · Aguardando (previsão/chamado) · Aguardando repasse · "Recursado R$ X em dd/mm/aaaa" · "Glosa em análise R$ X" · "Acatado R$ X" · Recurso recebido/negado · Parcial · Glosado. Lote aberto: na coluna Situação só o selo curto; o detalhe de cada guia de glosa/recurso vai numa **linha logo abaixo da guia**, na largura toda, em texto corrido: glosado, **Crítica** (MOTIVO DE GLOSA / CRÍTICA DE GLOSA), recurso/justificativa (JUSTIFICATIVA DE GLOSA / JUSTIFICATIVA) e observação (OBSERVAÇÃO — o sync só manda a observação nas linhas de glosa/recurso, e nunca a anotação interna dos robôs — 'PAGO R$ … NÃO BAIXADO', 'INCLUÍDO…', 'BAIXA PELO…', 'CHAMADO…', 'Faturado pelo…'), recurso negado/recebido com a data da resposta. Filtros: Pagas, Aguardando, Recursadas, Acatadas, Em análise, Glosadas. Colunas `justificativa` e `observacao` gravadas pelo sync desde 09/12.
- `abaRecursos` — aba **Recursos** (abaixo; a equipe abre pelo botão "Recursos" do prestador; para os outros a API dá 404).
- **Recursos** (aba da opção `abaRecursos`, hoje só a INTEGRADA INFANTIL — Gustavo 26/11) — cartões com recursado, recurso recebido, recurso negado, recurso em análise, glosas em análise para recurso (STATUS ATENÇÃO) e glosas acatadas (STATUS ACATADO); lista dos recursos realizados (convênio + **data do envio** + lote, fechado com os totais, abre com as guias, o motivo da glosa e a resposta do convênio), filtros de convênio e situação. Data do recurso: "RECURSADO DIA dd/mm/aa(aa)" do STATUS ou do STATUS INICIAL; sem isso, a `<dataRecurso>` do XML de resposta (prestadores de `RECURSOS_XML`: PATHOLOGY e INTEGRADA INFANTIL). Recebido = acatado do XML (sem XML, o recebido da linha); negado = glosado que sobrou na linha respondida. Contas em `api/_lotes.js` (`montarRecursos`). A equipe abre pelo botão "Recursos" do prestador.
- **Protocolos**, **Espelhos de pagamento** e **Repasses** — PDFs para abrir/baixar (sempre pelo servidor, nunca link público). Espelhos = espelhos/demonstrativos de pagamento dos convênios (categoria `espelho`), agrupados pela competência do pagamento, com filtro de competência, convênio e executante; a equipe vê no portal do prestador.
- **Resumo** (aba) — folha única da competência: para cada convênio e tipo de lote, **Guias, Faturado, Recebido, Glosado, A receber, % glosa** (mesmas contas do painel; subtotal por convênio e total batem com o painel) e **Situação** ("Pago em dd/mm/aaaa"; "Aguardando pagamento dia dd/mm/aaaa"; Bradesco "… até dd/mm/aaaa"; parte paga e parte aguardando = "Pago em dd/mm · resto aguardando …"; sem previsão = "(sem data)"; o mesmo texto aparece no cabeçalho de cada lote em Faturas), e "Por médico" (mesmas colunas) nas clínicas com médicos. **Baixar PDF** = só a folha (A4 deitada, para caberem as colunas); **Baixar com as capas** = folha + PDFs dos protocolos da competência que a equipe anexou em Protocolos (ordem convênio → data). Sem protocolo anexado, avisa. Montado no navegador com pdf-lib (`js/vendor/pdf-lib.min.js`). A equipe abre o mesmo resumo pelo botão Resumo do prestador.

**Aba "Lançamentos"** (Gustavo 10/12/2026; só aparece para o prestador que tem lançamentos — hoje MARCELO RAPOSO; NILTON e FERNANDO BATISTA quando a planilha deles ganhar a aba) — atendimentos que o HOSPITAL UNIMED lançou para o médico em outros convênios (Petrobras, Cassi, Assim, Integral, Particular), pagos pelo espelho da Unimed. Vem da aba **LANÇAMENTOS** da planilha do convênio (qualquer convênio; `sync/sincronizar.py` lê pelo nome do cabeçalho: COMPETÊNCIA, DATA DO LANÇAMENTO, HORA, CONVÊNIO, CONTA HOSPITAL, DATA ENTREGA DA CONTA, ATENDIMENTO, PACIENTE, CÓDIGO, PROCEDIMENTO, QTD, VALOR LANÇADO, VALOR PAGO, DIFERENÇA, ESPELHO, DOC. ESPELHO, DATA PAGAMENTO, STATUS, OBSERVAÇÃO) e vai para a tabela `lancamentos`; cada sincronização da planilha troca os lançamentos dela (prestador + convênio da planilha); planilha sem a aba não mexe em nada. Tela: um bloco fechado por competência (mês do lançamento, mais recente primeiro) com lançado, pago e em aberto (lançado das linhas que não são PAGO/PAGO A MENOR); aberto: data, convênio, paciente, código + procedimento, qtd, lançado, pago, data do pagamento, situação (Pago verde, Pago a menor vermelho, Detalhamento solicitado amarelo, Aguardando pagamento azul) e observação. `/api/prestador?acao=lancamentos` (404 para quem não tem).

**Aba exclusiva "Lotes Bradesco"** (só a PATHOLOGY — `ABAS_EXCLUSIVAS` em `api/_lib.js`; a equipe abre pelo botão "Lotes Bradesco" do prestador; para os outros a aba não aparece e `/api/prestador?acao=lotes` dá 404) — lotes do Bradesco Saúde e Operadora do ano (pela data de envio), com cara de planilha: faturado, cada pagamento picado com a data, glosa, aguardando, recurso em análise, acatado, recurso recebido (valor + data), recurso negado, situação e observação; totais no topo e no rodapé; filtros de convênio, mês de envio e situação; Excel (.xlsx) e PDF (logo à esquerda, "Gustavo Vidal / Coordenador / data" à direita). Contas em `api/_lotes.js`: linha baixada como recurso (STATUS INICIAL = RECURSADO) tem no recebido o original + o acatado — o original vai para a DATA DO PAGAMENTO INICIAL e o acatado (resposta do recurso em XML, `Demonstrativos\Recursos`, lida pelo sync só para os prestadores de `RECURSOS_XML`) para a DATA PAGAMENTO; o glosado que sobra é **recurso negado**, nunca glosa. Por lote: faturado = recebido + glosa + aguardando + recurso em análise + recurso recebido + recurso a receber + recurso negado.

**Chamado aberto no Bradesco** (Willian 26-27/11/2026) — quando passa o prazo de pagamento e o lote ainda tem guia sem pagamento, a equipe abre um chamado no portal Bradesco Referenciado e grava em `\faturasmed\Documents\CONTROLE DE PAGAMENTO\BRADESCO\<PRESTADOR>\CHAMADOS BRADESCO.json` (`{"<lote>": {"chamado", "aberto_em", "protocolo_bradesco", "guias_pendentes", "pacientes", "situacao"}}`). O sync manda os chamados junto com a planilha BRADESCO (tabela `chamados`; sem o arquivo, o prestador fica sem chamados; arquivo ilegível = mantém os de antes). Lote com chamado e ainda com valor aguardando: selo laranja **"Chamado aberto nº … · dd/mm/aaaa"** no lugar de "Aguardando restante/pagamento" (aba Lotes Bradesco, tela da equipe e cabeçalho do lote em Faturas; a observação "Prazo de pagamento venceu em …" continua) e as guias aguardando do lote ficam "Chamado aberto nº …". Vale para todo prestador que tiver o arquivo. Lote todo pago volta ao normal.

## De onde vêm os números

`sync/sincronizar.py` (Python 3 + `openpyxl`) procura `\\faturasmed\Documents\CONTROLE DE PAGAMENTO\<CONVÊNIO>\<PRESTADOR>\<PRESTADOR> - <CONVÊNIO>.xlsx`, **copia** cada planilha para uma pasta temporária (o original nunca é aberto), lê a aba `CONTROLE` (Petrobras: `Plan1`), localiza cada coluna **pelo nome do cabeçalho** (Unimed usa nomes longos) e manda um convênio por vez para `/api/sync`. Cada envio substitui todas as linhas daquele prestador + convênio, numa transação. Célula com **fórmula sem valor calculado** (planilha salva pelo openpyxl dos robôs perde o cache: ex. VALOR RECEBIDO `=N193`) é calculada pelo sync quando é simples (referências de célula, números, + - * / e parênteses); fórmula complexa fica vazia e sai aviso no log (Gustavo 26/11).

```
python sync/sincronizar.py --url http://localhost:3000 --token teste                 # local
python sync/sincronizar.py --url https://<sistema> --login <usuario.da.equipe>      # produção (senha: FATURAS_SYNC_SENHA ou pergunta)
python sync/sincronizar.py --json saida.json                                         # só gera o JSON
python sync/sincronizar.py --prestador "RENAN BRITO" --url ... --login ...           # um prestador
```
Os prestadores sincronizados ficam na lista `PRESTADORES` no começo do script.

`sync/importar_capas.py` anexa como **protocolos** os PDFs de capa que os robôs de faturamento salvam em `Z:\FATURAMENTO\<CONVÊNIO>\<mês>\` (Bradesco `… - <protocolo> - CAPA.pdf`, Petrobras `… - LOTE n …` com o número do protocolo lido de dentro do PDF, SulAmérica `… - GRD n - dd.mm.aa.pdf`, Amil `<PRESTADOR>.pdf` com a lista de protocolos). Mesmo prestador + número não entra duas vezes; roda todo dia depois da sincronização (mesmo .bat). A competência do protocolo segue a do lote na planilha (coluna COMP), não a pasta do mês. Unimed ainda não. A senha nunca fica em arquivo. Para rodar todo dia, agendar no Agendador de Tarefas do Windows num PC com acesso a `\\faturasmed`.

`sync/importar_espelhos.py` anexa como **espelhos de pagamento** os PDFs de `\\faturasmed\Documents\CONTROLE DE PAGAMENTO\<CONVÊNIO>\<PASTA>\`: Unimed `ESPELHO DE PAGAMENTO\Analitico|ESBOÇO DE NOTA FISCAL\MM-AAAA … SEQ n.pdf` (o Sintético não entra — Willian 23/11); Bradesco `Demonstrativos\Processados\SAUDE|OPERADORA_DEMOSTRATIVO_…_AAAA-MM-Qn.pdf` (competência pela "Data do pagamento" do PDF; `Recursos` = demonstrativo de recurso de glosa, fica fora); Mediservice `Demonstrativo de Pagamento\DEMONSTRATIVO MM-AAAA - PAGO dd-mm-aaaa.pdf`; SulAmérica `Demonstrativos\Novos\AAAA-MM-DD pagamento\DEMONSTRATIVO DE PAGAMENTO ….pdf` (a Análise de conta não entra — Willian 24/11). Petrobras ainda não tem PDF (só planilhas). Competência = a do pagamento, desde 07/2026 (`--desde`). Pastas de `PASTAS_EXTRAS` vão para o prestador principal com o executante; pasta que não é prestador cadastrado é ignorada. Mesmo prestador + mesmo nome não entra duas vezes (nem o que a equipe excluiu); roda todo dia no mesmo .bat. `--so-listar` mostra o que faria e o total em MB, sem login.

Regras aplicadas:
- **Competência** = coluna **COMP** da planilha quando preenchida (decisão do Gustavo em 23/11/2026: ele mantém as competências à mão; `PLANILHA_MANDA` no script). Linha sem COMP: fechamento/envio do lote. **Unimed**: mês de envio. Outros: dentro do mês, se há um grupo de envios no começo (terminando até o dia 15), uma pausa ≥ 7 dias e depois outros envios, o primeiro grupo é da competência anterior; sem pausa assim, envio até o **5º dia útil** é da competência anterior. Sem data do lote: coluna COMP. `--detalhe` mostra as datas e a competência de cada grupo.
- **Bradesco** separado: carteirinha começando com **954** = BRADESCO OPERADORA, o resto = BRADESCO SAÚDE; sem carteirinha, lote 341 = Operadora, 340 = Saúde.
- **Unimed com glosa negativa** (pagou mais que o faturado): não conta como glosa; o recebido é o real.
- **Tipo de guia**: CONSULTA → Consulta; SADT, SP/SADT, SP-SADT → SADT; GIH/HI/HONORÁRIO → Honorário (GIH); INTERNAÇÃO → Internação. TIPO vazio na planilha (ex.: Amil desde 08/2026) é completado no sync: tipo das outras linhas do mesmo lote → código de consulta (10101012…) → o tipo da planilha quando ela só tem um; sem nada disso, "Outros" (Gustavo 09/12). Guias = números de guia distintos.
- **Exceções de competência (09/12/2026)**: Petrobras da **OXIGENIO** (faturada pelo Hospital São João Batista, status AGUARDANDO REPASSE, DATA LOTE = data do scan) = coluna **COMP** sempre (Willian 04/12; `PLANILHA_MANDA_CONVENIO_PRESTADOR`). Amil da **OXIGENIO**: DATA LOTE dia 01 é data real de envio, não marcador (`DIA_01_REAL_CONVENIO_PRESTADOR`).
- **Situação** da linha: sem recebido e sem glosa = aguardando; recebido e glosa = parcial; só glosa = glosado; resto = pago. **A receber** = faturado das linhas aguardando; **% glosa** = glosado ÷ faturado.
- **Previsão de pagamento** (usada na Situação do resumo, em Faturas e em Protocolos): prioridade protocolo cadastrado pela equipe → coluna da planilha → regra do convênio. Regras em `REGRAS_PREVISAO` (`api/_lib.js`), contadas da data do lote (fechamento/envio): **Bradesco Saúde** consulta +10 dias, SADT +45, honorário +30; **Bradesco Operadora** consulta +30, honorário +45, SADT +55 (outro tipo: +60 Saúde / +65 Operadora); Unimed e Petrobras = último dia útil do mês seguinte à competência; Mediservice = dia 28 do mês seguinte; SulAmérica e outros ainda sem regra (fica vazio para a equipe preencher). A previsão da regra é gravada na sincronização (rodar de novo depois de mudar a regra). No envio de protocolo a sugestão usa o tipo do lote com aquele número; sem lote conhecido, a regra antiga.

## Tecnologia

HTML/CSS/JS puro sem build; `api/*.js` como funções serverless da Vercel; banco Neon (`@neondatabase/serverless`, tabelas criadas no primeiro acesso); PDFs no Vercel Blob **privado** (download pela API, que confere a sessão); sessão por cookie HttpOnly; senha com scrypt + sal; bloqueio de 15 min após 8 senhas erradas. Celular: abaixo de 720 px tudo em uma coluna, tabelas viram cartões, botões ≥ 44 px.

Em produção o PDF vai do navegador **direto para o Blob** (`js/vendor/blob-client.js`, token emitido por `api/upload.js`, só equipe, caminho `prestador-<id>/...`) e depois é registrado em `/api/documentos?acao=registrar`. No modo local passa pelo servidor.

## Rodar no PC

```
npm install
node dev-server.js
```
Abre em http://localhost:3000. Sem variáveis usa um banco embutido (PGlite) e grava os PDFs em `dados-local/`. Primeiro acesso da equipe: `admin` / `teste123` (só local). Depois: **Prestadores** → cadastrar → **Acessos** → novo acesso com perfil Prestador → `python sync/sincronizar.py --url http://localhost:3000 --token teste`.

## Colocar no ar (Vercel + Neon + Blob)

1. Importar o repositório na Vercel (framework *Other*).
2. Storage → **Blob store Private** ligado ao projeto (cria `BLOB_READ_WRITE_TOKEN`).
3. Banco no Neon → `DATABASE_URL`.
4. `ADMIN_LOGIN`, `ADMIN_NOME`, `ADMIN_SENHA` (ver `.env.example`). `SYNC_TOKEN` é opcional.
5. Deploy. Entrar como FaturasMed → Prestadores → cadastrar → Acessos → criar o login do prestador.

## Estrutura

- `api/_lib.js` — banco, PDFs, sessão, utilitários, regras de previsão.
- `api/auth.js` — entrar/sair/quem sou/trocar senha.
- `api/admin.js` — prestadores e acessos (só equipe).
- `api/prestador.js` — painel, faturas e resumo (o prestador só vê o próprio cadastro).
- `api/documentos.js` — protocolos e repasses (PDF privado; envio e exclusão só pela equipe).
- `api/upload.js` — token de envio direto para o Blob (só equipe).
- `api/sync.js` — recebe as planilhas de controle.
- `sync/sincronizar.py` — lê as planilhas e manda para `/api/sync`.
- `index.html`, `css/app.css`, `js/app.js` (núcleo), `js/prestador.js` (telas do prestador e aba Prestadores), `js/vendor/`.
- `dev-server.js` — servidor local de teste.
