// Módulo interno (o "_" na frente faz a Vercel não publicar como rota).
// Junta tudo que as rotas usam: banco, armazenamento dos PDFs, sessão,
// leitura/resposta de requisição e as regras de previsão de pagamento.
//
// Dois modos, escolhidos sozinhos pelas variáveis de ambiente:
//  - ONLINE (Vercel): DATABASE_URL (Neon/Postgres) + BLOB_READ_WRITE_TOKEN
//    (Vercel Blob, loja PRIVADA). Os PDFs nunca ficam com link público.
//  - LOCAL (teste no PC): sem essas variáveis, o banco é um Postgres
//    embutido (PGlite) e os PDFs vão para a pasta dados-local/.

const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

// Envio pelo servidor: na Vercel a função não recebe mais que 4,5 MB (por
// isso lá o PDF vai direto para o Blob); no PC não há esse limite.
const LIMITE_PDF = process.env.BLOB_READ_WRITE_TOKEN ? 4 * 1024 * 1024 : 300 * 1024 * 1024;
const LIMITE_PDF_DIRETO = 100 * 1024 * 1024; // teto de segurança do envio direto
// Convênios: os mesmos nomes das pastas de
// \\faturasmed\Documents\CONTROLE DE PAGAMENTO (de onde vêm as planilhas).
// Bradesco aparece separado em SAÚDE e OPERADORA (regra no sincronizar.py).
// Abas que só um prestador tem (nome do cadastro -> abas). Willian 24/11/2026: "Lotes Bradesco" só da PATHOLOGY.
// O prestador só vê a aba se estiver aqui, e a API recusa para os outros.
const ABAS_EXCLUSIVAS = { 'PATHOLOGY': ['lotes'] };
// Personalização por prestador (Gustavo 27/11/2026: cada prestador é personalizado do jeito dele; quem não está
// aqui fica com o comportamento padrão). Vai para o front em "opcoes" (sessão e lista de prestadores da equipe)
// e o front só liga cada comportamento se a opção estiver ativa. Opções:
//   abaRecursos        aba "Recursos" (recursos de glosa, glosas acatadas e em análise para recurso)
//   lotesFechados      Faturas: cada lote fechado (faturado, pago, glosado, aguardando) e abre ao clicar
//   atencaoEmAnalise   STATUS ATENÇÃO = selo "Glosado - Em análise para recurso" + filtro próprio
//   historicoGuia      coluna Situação com o histórico da guia (glosa, recurso, resposta) e o selo do recurso
//   seloLoteRecurso    selo do lote segue o recurso/glosa ("Recursado dia ...", "Recurso negado"...)
//   acatadoComoAcatado STATUS ACATADO = selo "Acatado"
//   cartoesRecursoClicaveis  aba Recursos: cartões dos totais filtram a lista (padrão dos cartões de Lotes Bradesco)
//   faturasPorConvenio Faturas: dentro do mês, um bloco FECHADO por convênio (sem lote; abre ao clicar), Unimed Macaé
//                      antes da Unimed Intercâmbio; linhas na ordem consulta, SADT, honorário; colunas Tipo, Paciente,
//                      Carteirinha, Guia, Data, Código, Procedimento, Faturado, Recebido, Glosado, Situação
//   lotesTabela        Faturas: cada LOTE é uma linha fechada de tabela (convênio, lote, envio, competência, tipo, guias,
//                      faturado, recebido, glosado, situação); clicar abre as guias (paciente, guia, senha, data, código,
//                      procedimento, qtd, valores, situação) logo abaixo, clicar de novo fecha
//   cartoesTipo        Faturas e Painel: cartões clicáveis por tipo de guia (Consulta, SADT, Honorário/GIH), no padrão
//                      dos cartões da aba Lotes Bradesco; no Faturas filtram, no Painel abrem Faturas já filtrada
//   faturasAbertas     Faturas: os blocos (convênio/lote) já vêm ABERTOS; clicar fecha
//   painelTipos        Painel conta SÓ estes tipos de guia (cartões, por convênio, gráfico); os outros só em Faturas
//   painelProcedimentos  Painel: por convênio, guias e faturado por tipo de procedimento (regra em PROCEDIMENTOS_GUIA)
//   recursoResumido    Faturas: do recurso só a data e o status da resposta (sem justificativa enviada nem texto da operadora)
//   semObservacao      Faturas: a OBSERVAÇÃO da planilha só aparece nas guias ACATADAS (Gustavo 11/12)
//   filtroRecursadas   Faturas: filtros Todas/Pagas/Glosadas/Recursadas/Aguardando; Glosadas = glosa sem recurso (glosado/parcial/em análise); Recursadas = recursado + recurso recebido/negado
//   blocosPF           Resumo (tela e PDF): convênios " PF" num bloco à parte, cada bloco com o seu total (Willian 16/12, HS)
//   semPorExecutante   Resumo: não mostra o bloco "Por executante" (Willian 16/12, RAFAEL PEÇANHA)
//   filtroAcatadas     Faturas: filtro "Acatadas" e as situações pelo selo da linha (Glosadas não inclui as acatadas)
// Gustavo 10/12/2026: pacote "honorários" do MARCELO RAPOSO, que vale também para NILTON e FERNANDO DE SIQUEIRA:
// cartões por tipo em Faturas, blocos abertos, ACATADO cinza + filtro, Painel e Resumo só de honorários (GIH).
const PACOTE_HONORARIOS = { cartoesTipo: true, faturasAbertas: true, acatadoComoAcatado: true, filtroAcatadas: true, painelTipos: ['HONORÁRIO'] };
const PERSONALIZACAO = {
  'INTEGRADA INFANTIL': { abaRecursos: true, lotesFechados: true, atencaoEmAnalise: true, historicoGuia: true, seloLoteRecurso: true, acatadoComoAcatado: true, cartoesRecursoClicaveis: true },   // Gustavo 26/11
  'NILBERTO SIQUEIRA': { resumoCentralizado: true, resumoSemNota: true },   // Willian 30/12: Resumo (aba e PDF) com tudo centralizado e sem o rodapé explicativo (piloto)
  'MARCELO RAPOSO': { faturasPorConvenio: true, ...PACOTE_HONORARIOS },   // Gustavo 03/12 (Unimed Macaé / Intercâmbio separadas no sync) + 10/12
  'NILTON': { faturasPorConvenio: true, ...PACOTE_HONORARIOS },           // Gustavo 03/12 + 10/12
  // Fernando: SEM painelTipos por enquanto — as planilhas dele (Bradesco, Petrobras, Unimed) não têm nenhuma guia
  // GIH/honorário (só consulta e SADT): Painel e Resumo ficariam vazios. Ligar quando houver honorário (10/12).
  'FERNANDO DE SIQUEIRA': { ...PACOTE_HONORARIOS, painelTipos: undefined },   // Gustavo 10/12 (Fernando Siqueira Baptista)
  'CLINICAR': { painelProcedimentos: 'CLINICAR' },   // Gustavo 11/12: Painel por convênio e procedimento (mesma regra do resumo mensal)
  'CLAUDIA LEMOS': { statusPlanilha: true, filtroRecursadas: true, semObservacao: true, recursoResumido: true, painelClicavel: true },   // Willian 15/12: cartões do Painel abrem Faturas filtrada;   // Gustavo 11/12: STATUS da planilha (recurso feito aparece como Recursado; recebido/negado também) e filtro "Recursadas" no lugar de "Glosadas"
  'OXIGENIO': { lotesTabela: true, statusPlanilha: true },   // Gustavo 09/12: lote = uma linha clicável; STATUS da planilha manda
  'FACIAL CARE': { lotesTabela: true, statusPlanilha: true },   // Gustavo 09/12: mesma visualização da OXIGENIO
  'HS ENDOSCOPIA': { blocosPF: { clinica: 'HS Endoscopia', pf: 'Humberto Henrique (PF)' } },   // Willian 16/12: Resumo em 2 blocos, cada um com o seu total
  'RAFAEL PEÇANHA': { semPorExecutante: true },   // Willian 16/12: só ele atende, sem o bloco "Por executante" no Resumo
};
// Procedimentos por ATENDIMENTO (opção painelProcedimentos — Gustavo 11/12/2026, CLINICAR). Atendimento = mesmo convênio +
// paciente (carteirinha + nome) + data: as guias do mesmo paciente no mesmo dia juntam os códigos (NÃO por guia).
// Paciente com DOIS procedimentos no mesmo dia (PFR + PSG, PLESTIS + PSG/CPAP) = DOIS atendimentos, cada um com os seus
// códigos (blocos): PLESTIS (40105016/024/040/083/091, com os PFR do mesmo dia) ou PFR (40105032/067/075, 41401514;
// SulAmérica 64601226); PSG (40103536, 40103528, 84220007, 96013214; SulAmérica 64601382); CPAP (40103544/96013230; o
// 84220007 junto de CPAP fica no bloco do CPAP e ele conta como PSG). Unimed: o 40103544 com PLESTIS no dia é do pacote
// do PLESTIS. Código fora das regras vai junto do primeiro bloco do atendimento; sem bloco nenhum = Outros (com os
// códigos, para ensinar depois). Cada parte é conferida com o valor certo do seu tipo.
const PROCEDIMENTOS_GUIA = {
  CLINICAR: {
    ordem: ['PFR', 'PFR COM VOLUMES', 'PICO DE FLUXO', 'PLESTIS', 'PLETISMOGRAFIA', 'PSG', 'CPAP', 'OUTROS'],
    // Pico de fluxo (Gustavo 11/12: Marco Aurelio 20/10, Unimed Macaé, autorizados só 40105067 + 41401514 = R$ 26,55): parte de
    // PFR só com esses códigos (sem 40105075/40105032/64601226 nem PLESTIS) é outro procedimento, não PFR incompleto.
    // PFR da Unimed com 40105032 = "PFR com volumes" (140,53; sem ele 114,40 — Gustavo 11/12).
    subtipos: [{ tipo: 'PICO DE FLUXO', de: 'PFR', so: ['40105067', '41401514'] }, { tipo: 'PFR COM VOLUMES', de: 'PFR', com: '40105032', conv: 'UNIMED' }],
    regras: [
      ['PLESTIS', ['40105016', '40105024', '40105040', '40105083', '40105091']],
      ['PFR', ['40105032', '40105067', '40105075', '41401514', '64601226']],
      // Gustavo 11/12 (Alda da Silva Couto 03/2026): 41501195 sozinho = pletismografia por lateralidade (R$ 54,00); com PLESTIS no dia vai no PLESTIS
      ['PLETISMOGRAFIA', ['41501195']],
      ['PSG', ['40103536', '40103528', '84220007', '96013214', '64601382']],
      ['CPAP', ['40103544', '96013230']],
    ],
    // PSG e CPAP no mesmo dia: separados só na Unimed (Gustavo 11/12: Adayr/Gloria = PSG 549,89 + CPAP 475,92). Nos outros
    // o PSG cobra os dois códigos juntos (Mediservice 40103528 + 40103544 = 728,69; Bradesco 40103544 + 84220007 = 951,49).
    blocos: [['PLESTIS', 'PFR', 'PLETISMOGRAFIA'], ['PSG', 'CPAP']],
    blocosConvenio: { 'UNIMED': [['PLESTIS', 'PFR', 'PLETISMOGRAFIA'], ['PSG'], ['CPAP']] },
    // 84220007 junto de CPAP vai no bloco do CPAP (e o bloco conta como PSG: Bradesco 40103544 + 84220007 = preço do PSG)
    // a taxa de sala 60036206 é SEMPRE do PSG do mesmo paciente/dia, nunca do PLESTIS (Gustavo 11/12: Breno Mussi Mena 01/09)
    juntoDe: { '84220007': 'CPAP', '60036206': 'PSG' },
    // Pacotes por convênio (tabela VALORES CLINICAR, 11/12): na Unimed a PLETISMOGRAFIA inclui o 40103544
    // (40103544 + 40105067 + 40105075 + 41401514 + 40105032 + 40105091 + 41501195): com PLESTIS no dia, ele fica no PLESTIS.
    pacotes: { 'UNIMED': { PLESTIS: ['40103544'] } },
    // Preços certos fixos (Gustavo 11/12/2026). Entrada: { conv, tipo, preco, variante?, desde?, ate?, tabela? } — desde/ate =
    // competência AAAA-MM (ate exclusivo). Convênio/tipo sem preço fixo usa o valor que mais se repete na competência.
    //  - SulAmérica: PSG por plano do beneficiário (regras.py da Sula) e PFR; reajuste de +2% a partir de 12/2026.
    //  - Mediservice PSG: duas composições válidas (40103536+84220007 = 951,49 até fev; 40103528+40103544 = 728,69 depois).
    //  - Unimed (tabela VALORES CLINICAR): Macaé e Intercâmbio Estadual/Federativa = mesma tabela; Intercâmbio Nacional = outra.
    //    PFR com 40105032 ("com volumes") = 140,53; sem = 114,40.
    precos: [
      ...[['Direto', 726.27, 740.80], ['Exato', 765.55, 780.86], ['Clássico/Básico', 806.89, 823.03], ['Especial/Executivo', 850.41, 867.42]]
        .flatMap(([v, antes, depois]) => [{ conv: 'SULAMÉRICA', tipo: 'PSG', variante: v, preco: antes, ate: '2026-12' },
                                          { conv: 'SULAMÉRICA', tipo: 'PSG', variante: v, preco: depois, desde: '2026-12' }]),
      { conv: 'SULAMÉRICA', tipo: 'PFR', preco: 670.00, ate: '2026-12' },
      { conv: 'SULAMÉRICA', tipo: 'PFR', preco: 683.40, desde: '2026-12' },
      // Petrobras e Bradesco: valores de referência conhecidos (Gustavo 11/12) — não usar a moda do mês (ex.: Petrobras PLESTIS
      // de jun/ago a 613,99 sem o 40105083 é "valor diferente", o certo é 731,34).
      { conv: 'PETROBRÁS', tipo: 'PFR', preco: 271.21 }, { conv: 'PETROBRÁS', tipo: 'PLESTIS', preco: 731.34 },
      { conv: 'PETROBRÁS', tipo: 'PSG', preco: 740.00 }, { conv: 'PETROBRÁS', tipo: 'CPAP', preco: 750.00 },
      ...['BRADESCO SAÚDE', 'BRADESCO OPERADORA'].flatMap(conv => [{ conv, tipo: 'PFR', preco: 129.36 }, { conv, tipo: 'PSG', preco: 951.49 }]),
      { conv: 'MEDISERVICE', tipo: 'PSG', variante: '40103536 + 84220007', preco: 951.49 },
      { conv: 'MEDISERVICE', tipo: 'PSG', variante: '40103528 + 40103544', preco: 728.69 },
      ...[['UNIMED MACAÉ', null], ['UNIMED INTERCÂMBIO', 'ESTADUAL']].flatMap(([conv, tabela]) => [
        { conv, tabela, tipo: 'PSG', preco: 549.89 }, { conv, tabela, tipo: 'CPAP', preco: 475.92 }, { conv, tabela, tipo: 'PLESTIS', preco: 738.38 },
        { conv, tabela, tipo: 'PFR', preco: 114.40 }, { conv, tabela, tipo: 'PFR COM VOLUMES', preco: 140.53 }, { conv, tabela, tipo: 'PICO DE FLUXO', preco: 26.55 }, { conv, tabela, tipo: 'PLETISMOGRAFIA', preco: 54.00 }]),
      ...[{ tipo: 'PSG', preco: 595.18 }, { tipo: 'CPAP', preco: 455.43 }, { tipo: 'PLESTIS', preco: 717.89 }, { tipo: 'PFR', preco: 114.40 },
          { tipo: 'PFR COM VOLUMES', preco: 140.53 }, { tipo: 'PICO DE FLUXO', preco: 26.55 }, { tipo: 'PLETISMOGRAFIA', preco: 54.00 }].map(x => ({ conv: 'UNIMED INTERCÂMBIO', tabela: 'NACIONAL', ...x })),
    ],
    // Unimed Intercâmbio tem duas tabelas válidas: cada atendimento fica na tabela cujo preço ele bate (empate: Nacional se a
    // operadora da planilha disser NACIONAL, senão Estadual) e aparece como "UNIMED INTERCÂMBIO ESTADUAL" / "... NACIONAL".
    tabelas: { 'UNIMED INTERCÂMBIO': ['ESTADUAL', 'NACIONAL'] },
  },
};
const soDigitos = c => String(c || '').replace(/\D/g, '');
function tipoProcedimentoGuia(regra, codigos){
  const r = PROCEDIMENTOS_GUIA[regra];
  if (!r) return 'OUTROS';
  const cods = new Set((codigos || []).map(soDigitos));
  const achou = r.regras.find(([, lista]) => lista.some(c => cods.has(c)));
  return achou ? achou[0] : 'OUTROS';
}
// códigos do atendimento que não estão em nenhuma regra (para "Outros")
function codigosForaDaRegra(regra, codigos){
  const r = PROCEDIMENTOS_GUIA[regra];
  const todos = new Set(r ? r.regras.flatMap(([, l]) => l) : []);
  return [...new Set((codigos || []).map(soDigitos).filter(c => c && !todos.has(c)))].sort();
}
// Divide um atendimento (itens = [{ codigo, valor, ref? }]) nas partes de cada bloco: [{ tipo, itens }].
function partirAtendimento(regra, itens, convenio){
  const r = PROCEDIMENTOS_GUIA[regra];
  const cv = String(convenio || '').toUpperCase();
  const classe0 = c => { const x = r.regras.find(([, l]) => l.includes(soDigitos(c))); return x ? x[0] : null; };
  const presentes = new Set(itens.map(i => classe0(i.codigo)).filter(Boolean));
  const pacote = Object.entries(r.pacotes || {}).filter(([p]) => cv.startsWith(p)).map(([, p]) => p);
  const classe = c => {
    const d = soDigitos(c);
    for (const p of pacote) for (const [tipo, cods] of Object.entries(p)) if (presentes.has(tipo) && cods.includes(d)) return tipo;
    if ((r.juntoDe || {})[d] && presentes.has(r.juntoDe[d])) return r.juntoDe[d];
    return classe0(d);
  };
  const cvBlocos = Object.entries(r.blocosConvenio || {}).find(([p]) => cv.startsWith(p));
  const partes = (cvBlocos ? cvBlocos[1] : r.blocos).map(tipos => ({ tipos, itens: [] }));
  const soltos = [];
  for (const it of itens){
    const cl = classe(it.codigo);
    const p = cl && partes.find(x => x.tipos.includes(cl));
    if (p) p.itens.push(it); else soltos.push(it);
  }
  const usadas = partes.filter(p => p.itens.length);
  if (!usadas.length) return [{ tipo: 'OUTROS', itens }];
  usadas[0].itens.push(...soltos);
  return usadas.map(p => {
    let tipo = tipoProcedimentoGuia(regra, p.itens.map(i => i.codigo));
    const cods = p.itens.map(i => soDigitos(i.codigo));
    for (const s of r.subtipos || []){
      if (tipo !== s.de || (s.conv && !cv.startsWith(s.conv))) continue;
      const daClasse = cods.filter(c => classe0(c) === s.de);
      if (s.so && daClasse.length && daClasse.every(c => s.so.includes(c))) tipo = s.tipo;
      else if (s.com && cods.includes(s.com)) tipo = s.tipo;
    }
    return { tipo, itens: p.itens };
  });
}
// Classifica ATENDIMENTOS: ats = [{ id?, competencia, convenio, operadora, paciente, data, itens: [{ codigo, valor, ref? }] }].
// Cada atendimento vira 1+ partes (partirAtendimento) e cada parte vira 1+ UNIDADES: o valor certo do tipo (preço fixo ou o
// que mais se repete), N vezes o valor certo (qtd 2 / código repetido) ou a soma com o valor certo de outro tipo do mesmo
// convênio (ex.: Unimed PLESTIS 738,38 + um 40103544 extra 475,92). O que não fecha = "valor diferente" (unitário = o certo).
// Em cada parte: proc_conv, proc_tipo, proc_chaves (chaves "tipo|variante|dif" das unidades), proc_dif, unidades.
// Devolve { linhas: resumo por competência + convênio + tipo (+ variante, + "valor diferente" com a lista), partes }.
function resumirAtendimentos(regra, ats){
  const cfg = PROCEDIMENTOS_GUIA[regra];
  const r2 = v => Math.round(v * 100) / 100;
  const perto = (a, b) => Math.abs(a - b) <= 0.05;
  const convBase = a => {
    if (!/^UNIMED/.test(a.convenio) || !a.operadora) return a.convenio;
    const op = String(a.operadora).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
    return op.includes('MACAE') ? 'UNIMED MACAÉ' : 'UNIMED INTERCÂMBIO';
  };
  const precosDe = (conv, comp, tabela) => (cfg.precos || []).filter(e => e.conv === conv && (!e.desde || comp >= e.desde) && (!e.ate || comp < e.ate)
    && (!tabela || !e.tabela || e.tabela === tabela));
  // monta as unidades de uma parte com uma lista de preços { tipo: [{ preco, variante }] } (null = não fecha)
  const fechar = (p, tabelaPrecos) => {
    const meus = tabelaPrecos[p.proc_tipo] || [];
    for (const e of meus) if (perto(p.valor, e.preco)) return [{ tipo: p.proc_tipo, variante: e.variante || null, unit: e.preco, qtd: 1, valor: p.valor }];
    for (const e of meus) for (let n = 2; n <= 4; n++) if (e.preco > 0 && perto(p.valor, n * e.preco)) return [{ tipo: p.proc_tipo, variante: e.variante || null, unit: e.preco, qtd: n, valor: p.valor }];
    for (const e of meus) for (const [t2, l2] of Object.entries(tabelaPrecos)) for (const e2 of l2){
      if ((t2 === p.proc_tipo && e2 === e) || !(e2.preco > 0)) continue;
      if (perto(p.valor, e.preco + e2.preco)) return [{ tipo: p.proc_tipo, variante: e.variante || null, unit: e.preco, qtd: 1, valor: e.preco },
        { tipo: t2, variante: e2.variante || null, unit: e2.preco, qtd: 1, valor: r2(p.valor - e.preco) }];
    }
    return null;
  };
  const porTipo = lista => { const o = {}; lista.forEach(e => (o[e.tipo] = o[e.tipo] || []).push(e)); return o; };
  // Gustavo 11/12/2026: a parte que não fecha com o preço certo mas foi PAGA INTEIRA (cada código recebido = faturado, sem
  // glosa) está certa — é a composição que o convênio autorizou e pagou (ex.: Marcos Sidnei 03/09, PLESTIS sem a oximetria,
  // 710,17; Sara 03/09 Bradesco, pico de fluxo x2, 137,94). Vira a variante "conforme autorizado e pago", não "valor diferente".
  const num = v => (v === null || v === undefined || v === '') ? null : Number(v);
  const pagoInteiro = p => p.itens.length > 0 && p.itens.every(i => {
    const rec = num(i.recebido !== undefined ? i.recebido : i.ref && i.ref.recebido);
    const glo = num(i.glosado !== undefined ? i.glosado : i.ref && i.ref.glosado);
    return rec !== null && Math.abs(rec - i.valor) <= 0.05 && !(glo > 0.05);
  });
  const PAGO = 'conforme autorizado';   // Gustavo 11/12: o Resumo é de faturamento (sem falar de pagamento)
  const naoFecha = (p, unit) => pagoInteiro(p)
    ? [{ tipo: p.proc_tipo, variante: PAGO, unit: p.valor, qtd: 1, valor: p.valor }]
    : [{ tipo: p.proc_tipo, variante: null, unit, qtd: 1, valor: p.valor, dif: true }];
  // 1) partes
  const porAt = [];
  for (const a of ats){
    const itens = (a.itens || []).map(i => ({ ...i, codigo: soDigitos(i.codigo), valor: Number(i.valor) || 0 }));
    const conv = convBase(a);
    const ps = partirAtendimento(regra, itens, a.convenio).map((p, n) => ({ id: `${a.id || ''}#${n}`, competencia: a.competencia, proc_conv: conv,
      proc_tipo: p.tipo, paciente: a.paciente, data: a.data, itens: p.itens, codigos: [...new Set(p.itens.map(i => i.codigo).filter(Boolean))].sort(),
      valor: r2(p.itens.reduce((s, i) => s + i.valor, 0)) }));
    // convênio com duas tabelas (Unimed Intercâmbio): fica a tabela que fecha mais partes
    const tabelas = (cfg.tabelas || {})[conv];
    if (tabelas){
      const nacional = /NACIONAL/i.test(String(a.operadora || ''));
      const placar = tabelas.map(t => ({ t, n: ps.filter(p => fechar(p, porTipo(precosDe(conv, a.competencia, t)))).length }));
      placar.sort((x, y) => y.n - x.n || ((y.t === 'NACIONAL') === nacional) - ((x.t === 'NACIONAL') === nacional));
      ps.forEach(p => { p.tabela = placar[0].t; p.proc_conv = `${conv} ${placar[0].t}`; p.conv_precos = conv; });
    }
    porAt.push(...ps);
  }
  // 2) unidades: preço fixo primeiro; os outros pelo valor que mais se repete na competência (convênio + tipo)
  const semFixo = new Map();
  for (const p of porAt){
    if (p.proc_tipo === 'OUTROS'){ p.unidades = [{ tipo: 'OUTROS', variante: null, unit: null, qtd: 1, valor: p.valor, outros: true }]; continue; }
    const lista = precosDe(p.conv_precos || p.proc_conv, p.competencia, p.tabela);
    if (lista.some(e => e.tipo === p.proc_tipo)){
      const tab = porTipo(lista);
      const u = fechar(p, tab);
      const certos = tab[p.proc_tipo];
      p.unidades = u || naoFecha(p, certos.length === 1 ? certos[0].preco : null);
      continue;
    }
    const k = `${p.competencia}|${p.proc_conv}`;
    if (!semFixo.has(k)) semFixo.set(k, []);
    semFixo.get(k).push(p);
  }
  for (const ps of semFixo.values()){
    const modas = {};
    const tipos = [...new Set(ps.map(p => p.proc_tipo))];
    for (const t of tipos){
      const g = ps.filter(p => p.proc_tipo === t);
      const cont = new Map();
      g.forEach(p => { const c = Math.round(p.valor * 10) / 10; cont.set(c, (cont.get(c) || 0) + 1); });
      const moda = [...cont.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0][0];
      const exatos = new Map();
      g.filter(p => Math.round(p.valor * 10) / 10 === moda).forEach(p => exatos.set(p.valor, (exatos.get(p.valor) || 0) + 1));
      modas[t] = [{ tipo: t, preco: [...exatos.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0][0] }];
    }
    for (const p of ps) p.unidades = fechar(p, modas) || naoFecha(p, modas[p.proc_tipo][0].preco);
  }
  // 3) resumo
  const chave = u => `${u.tipo}|${u.variante || ''}|${u.dif ? 'dif' : ''}`;
  const grupos = new Map();
  for (const p of porAt){
    p.proc_chaves = p.unidades.map(chave);
    p.proc_dif = p.unidades.some(u => u.dif);
    p.proc_unit = p.unidades[0].unit; p.proc_var = p.unidades[0].variante;
    for (const u of p.unidades){
      const k = `${p.competencia}|${p.proc_conv}|${chave(u)}`;
      if (!grupos.has(k)) grupos.set(k, { competencia: p.competencia, convenio: p.proc_conv, tipo: u.tipo, variante: u.variante || null, diferente: !!u.dif,
        outros: !!u.outros, units: new Set(), qtd: 0, valor: 0, ps: [] });
      const g = grupos.get(k);
      g.qtd += u.qtd; g.valor = r2(g.valor + u.valor); if (u.unit !== null && u.unit !== undefined) g.units.add(u.unit); g.ps.push(p);
    }
  }
  const item = p => ({ paciente: p.paciente, data: p.data, codigos: p.codigos, valor: p.valor });
  const ordenar = ls => ls.map(item).sort((x, y) => String(x.data).localeCompare(String(y.data)) || String(x.paciente).localeCompare(String(y.paciente)));
  const linhas = [...grupos.values()].map(g => {
    const l = { competencia: g.competencia, convenio: g.convenio, tipo: g.tipo, qtd: g.qtd, valor: g.valor };
    if (g.variante) l.variante = g.variante;
    l.unitario = g.units.size === 1 ? [...g.units][0] : null;
    if (g.diferente){ l.diferente = true; l.itens = ordenar(g.ps); }
    if (g.outros){ l.unitario = null; l.codigos = [...new Set(g.ps.flatMap(p => codigosForaDaRegra(regra, p.codigos)))].sort(); l.itens = ordenar(g.ps); }
    return l;
  });
  return { linhas, partes: porAt };
}
const opcoesPrestador = nome => ({ ...(PERSONALIZACAO[String(nome || '').trim().toUpperCase()] || {}) });
const abasExtras = nome => (ABAS_EXCLUSIVAS[String(nome || '').trim().toUpperCase()] || [])
  .concat(opcoesPrestador(nome).abaRecursos ? ['recursos'] : []);
// Abas do prestador incluindo as que dependem dos dados: "Lançamentos" (Gustavo 10/12/2026) só para quem tem
// linhas na tabela lancamentos (aba LANÇAMENTOS da planilha: MARCELO RAPOSO; depois NILTON e FERNANDO BATISTA).
async function abasDoPrestador(db, prestadorId, nome){
  const abas = abasExtras(nome);
  if (prestadorId){
    const [l] = await db.query(`SELECT 1 AS tem FROM lancamentos WHERE prestador_id = $1 LIMIT 1`, [prestadorId]);
    if (l) abas.push('lancamentos');
    // Aba "Cirurgias" (Willian 30/12/2026, só NILBERTO por enquanto): aparece para quem tem linhas na tabela cirurgias.
    const [c] = await db.query(`SELECT 1 AS tem FROM cirurgias WHERE prestador_id = $1 LIMIT 1`, [prestadorId]);
    if (c) abas.push('cirurgias');
  }
  return abas;
}

const CONVENIOS_PRESTADOR = ['AMIL', 'ASSIM', 'BRADESCO SAÚDE', 'BRADESCO OPERADORA', 'CABERJ - INTEGRAL', 'CABERJ - SAÚDE', 'CASSI', 'MEDISERVICE', 'OMINT', 'PETROBRÁS', 'SULAMÉRICA', 'UNIMED', 'VALE'];
// Previsão de pagamento sugerida por convênio. Para cadastrar a regra de um
// convênio novo, basta acrescentar aqui:
//   { tipo: 'dias_apos_envio', dias: N }           -> data de envio + N dias
//     (+ por_tipo: { CONSULTA: N, SADT: N, 'HONORÁRIO': N } -> dias pelo tipo de guia do lote)
//   { tipo: 'ultimo_dia_util_mes_seguinte' }       -> último dia útil do mês seguinte à competência
//   { tipo: 'dia_fixo_mes_seguinte', dia: N }      -> dia N do mês seguinte à competência
// Convênio sem regra: a previsão fica vazia para a equipe preencher.
// A chave pode ser o nome completo ou o começo dele ("UNIMED" vale para UNIMED ...).
const REGRAS_PREVISAO = {
  // Bradesco: dias a partir do fechamento/envio do lote por TIPO DE GUIA (Willian 23/11);
  // tipo fora da lista ou desconhecido = a regra antiga do Medware (dias).
  'BRADESCO SAÚDE': { tipo: 'dias_apos_envio', dias: 60, por_tipo: { 'CONSULTA': 10, 'SADT': 45, 'HONORÁRIO': 30 } },
  'BRADESCO OPERADORA': { tipo: 'dias_apos_envio', dias: 65, por_tipo: { 'CONSULTA': 30, 'HONORÁRIO': 45, 'SADT': 55 } },
  'UNIMED': { tipo: 'ultimo_dia_util_mes_seguinte' },
  'PETROBRÁS': { tipo: 'ultimo_dia_util_mes_seguinte' },          // Willian 23/11
  'PETROBRAS': { tipo: 'ultimo_dia_util_mes_seguinte' },
  'MEDISERVICE': { tipo: 'dia_fixo_mes_seguinte', dia: 28 },      // Willian 23/11: dia 28 do mês seguinte ao fechamento
};
const TIPOS_REPASSE = ['Repasse instrumentador', 'Repasse honorário', 'Espelho de pagamento', 'Demonstrativo de pagamento', 'Outro'];

// "Bradesco Saúde" -> "BRADESCO-SAUDE" (para nome de arquivo e pasta)
function slug(texto){
  return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
}
const HORAS_SESSAO = 12;
const PASTA_LOCAL = path.join(__dirname, '..', 'dados-local');

// ---------------------------------------------------------------- banco

let dbPromise = null;
function conectar(){
  if (dbPromise) return dbPromise;
  dbPromise = (async () => {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (url){
      const { neon } = require('@neondatabase/serverless');
      const sql = neon(url);
      return {
        query: (texto, params = []) => sql.query(texto, params),
        // Várias consultas numa transação só (tudo ou nada).
        transacao: (lista) => sql.transaction(lista.map(([texto, params]) => sql.query(texto, params || []))),
      };
    }
    const { PGlite } = await import('@electric-sql/pglite');
    fs.mkdirSync(PASTA_LOCAL, { recursive: true });
    const pg = new PGlite(path.join(PASTA_LOCAL, 'banco'));
    return {
      query: async (texto, params = []) => (await pg.query(texto, params)).rows,
      transacao: (lista) => pg.transaction(async tx => {
        const saida = [];
        for (const [texto, params] of lista) saida.push((await tx.query(texto, params || [])).rows);
        return saida;
      }),
    };
  })();
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

let esquemaPronto = null;
function prepararBanco(){
  if (esquemaPronto) return esquemaPronto;
  esquemaPronto = (async () => {
    const db = await conectar();
    // Prestador = médico/clínica cliente da Faturas Med. O nome é o mesmo da
    // pasta das planilhas em CONTROLE DE PAGAMENTO.
    await db.query(`CREATE TABLE IF NOT EXISTS prestadores (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL UNIQUE,
      ativo BOOLEAN NOT NULL DEFAULT true,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    // perfil: 'faturas' (equipe, administra tudo) ou 'prestador' (só vê o seu).
    await db.query(`CREATE TABLE IF NOT EXISTS usuarios (
      id SERIAL PRIMARY KEY,
      login TEXT NOT NULL UNIQUE,
      nome TEXT NOT NULL,
      perfil TEXT NOT NULL CHECK (perfil IN ('faturas','prestador')),
      prestador_id INT REFERENCES prestadores(id),
      salt TEXT NOT NULL,
      hash TEXT NOT NULL,
      ativo BOOLEAN NOT NULL DEFAULT true,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    // Guarda só o hash do token: quem ler o banco não consegue entrar.
    await db.query(`CREATE TABLE IF NOT EXISTS sessoes (
      token_hash TEXT PRIMARY KEY,
      usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      expira_em TIMESTAMPTZ NOT NULL
    )`);
    // Último acesso e quantas vezes entrou (Gustavo 09/12/2026: aba Prestadores ativos).
    // Gravado a cada login bem-sucedido (api/auth.js). Quem já tinha sessão aberta antes
    // da coluna existir ganha o último acesso pela sessão (início = expira_em - HORAS_SESSAO).
    await db.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS ultimo_acesso TIMESTAMPTZ`);
    await db.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS total_acessos INT NOT NULL DEFAULT 0`);
    await db.query(
      `UPDATE usuarios u SET ultimo_acesso = s.inicio
         FROM (SELECT usuario_id, max(expira_em) - ($1 || ' hours')::interval AS inicio FROM sessoes GROUP BY usuario_id) s
        WHERE s.usuario_id = u.id AND u.ultimo_acesso IS NULL`,
      [String(HORAS_SESSAO)]
    );
    // "Acesso enviado ao prestador" (Gustavo 09/12/2026): SÓ a marcação manual da equipe vale
    // (a equipe entra pelo login do prestador para conferir antes de mandar, então "já entrou" não é "enviado").
    await db.query(`ALTER TABLE prestadores ADD COLUMN IF NOT EXISTS acesso_enviado_em TIMESTAMPTZ`);
    await db.query(`ALTER TABLE prestadores ADD COLUMN IF NOT EXISTS acesso_enviado_por INT REFERENCES usuarios(id)`);
    // Desfaz as marcações automáticas da primeira versão (sem quem marcou); a manual sempre grava quem.
    await db.query(`UPDATE prestadores SET acesso_enviado_em = NULL WHERE acesso_enviado_em IS NOT NULL AND acesso_enviado_por IS NULL`);
    await db.query(`CREATE TABLE IF NOT EXISTS tentativas_login (
      login TEXT NOT NULL,
      quando TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    // Uma linha por procedimento da planilha CONTROLE. A sincronização troca
    // todas as linhas do prestador + planilha (fonte) de uma vez.
    // situacao: pago | glosado | parcial | aguardando (calculada dos valores).
    // fonte = convênio da planilha (pasta); convenio pode ser mais específico
    // (planilha BRADESCO -> BRADESCO SAÚDE / BRADESCO OPERADORA).
    await db.query(`CREATE TABLE IF NOT EXISTS producao (
      id BIGSERIAL PRIMARY KEY,
      prestador_id INT NOT NULL REFERENCES prestadores(id) ON DELETE CASCADE,
      fonte TEXT,
      convenio TEXT NOT NULL,
      operadora TEXT,
      competencia CHAR(7) NOT NULL,
      lote TEXT,
      data_lote DATE,
      tipo TEXT NOT NULL,
      tipo_original TEXT,
      paciente TEXT,
      guia TEXT,
      data DATE,
      grau TEXT,
      codigo TEXT,
      procedimento TEXT,
      qtd NUMERIC,
      faturado NUMERIC(14,2) NOT NULL DEFAULT 0,
      recebido NUMERIC(14,2),
      glosado NUMERIC(14,2),
      data_pagamento DATE,
      status TEXT,
      situacao TEXT NOT NULL,
      motivo_glosa TEXT,
      previsao_pagamento DATE
    )`);
    await db.query(`CREATE INDEX IF NOT EXISTS producao_por_mes ON producao (prestador_id, competencia)`);
    await db.query(`CREATE INDEX IF NOT EXISTS producao_por_fonte ON producao (prestador_id, fonte)`);
    await db.query(`CREATE INDEX IF NOT EXISTS producao_por_convenio ON producao (prestador_id, convenio)`);
    // Médico dentro do prestador (clínica com vários médicos: Azul, CAEM). NULL = sem médico.
    await db.query(`ALTER TABLE producao ADD COLUMN IF NOT EXISTS medico TEXT`);
    // Recurso de glosa (aba Lotes Bradesco, 24/11/2026): status/data do pagamento original da linha
    // baixada como recurso e o recursado/acatado da resposta do recurso (XML). Vazio nos outros prestadores.
    await db.query(`ALTER TABLE producao ADD COLUMN IF NOT EXISTS status_inicial TEXT`);
    await db.query(`ALTER TABLE producao ADD COLUMN IF NOT EXISTS data_pagamento_inicial DATE`);
    await db.query(`ALTER TABLE producao ADD COLUMN IF NOT EXISTS recurso_recursado NUMERIC(14,2)`);
    await db.query(`ALTER TABLE producao ADD COLUMN IF NOT EXISTS recurso_acatado NUMERIC(14,2)`);
    // Aba Recursos (Gustavo 26/11/2026): data do envio do recurso (planilha ou XML), protocolo do recurso (XML)
    // e a RESPOSTA DA OPERADORA da planilha.
    await db.query(`ALTER TABLE producao ADD COLUMN IF NOT EXISTS recurso_data DATE`);
    await db.query(`ALTER TABLE producao ADD COLUMN IF NOT EXISTS recurso_protocolo TEXT`);
    await db.query(`ALTER TABLE producao ADD COLUMN IF NOT EXISTS resposta_operadora TEXT`);
    await db.query(`ALTER TABLE producao ADD COLUMN IF NOT EXISTS carteirinha TEXT`);   // Gustavo 03/12: carteirinha em Faturas
    await db.query(`ALTER TABLE producao ADD COLUMN IF NOT EXISTS senha TEXT`);   // Gustavo 09/12: senha da guia em Faturas
    // Gustavo 09/12: status da planilha manda (OXIGENIO) — crítica + justificativa + observação no lote aberto
    await db.query(`ALTER TABLE producao ADD COLUMN IF NOT EXISTS justificativa TEXT`);
    await db.query(`ALTER TABLE producao ADD COLUMN IF NOT EXISTS observacao TEXT`);
    // Aba "Lançamentos" (Gustavo 10/12/2026): atendimentos que o HOSPITAL UNIMED lançou para o médico em outros
    // convênios (Petrobras, Cassi, Assim, Integral, Particular), pagos pelo espelho da Unimed. Vem da aba
    // LANÇAMENTOS da planilha do convênio (sync/sincronizar.py); cada sincronização da planilha troca os
    // lançamentos dela (prestador + fonte). A aba do portal só aparece para quem tem linhas aqui.
    await db.query(`CREATE TABLE IF NOT EXISTS lancamentos (
      id BIGSERIAL PRIMARY KEY,
      prestador_id INT NOT NULL REFERENCES prestadores(id) ON DELETE CASCADE,
      fonte TEXT NOT NULL,
      competencia CHAR(7) NOT NULL,
      data_lancamento DATE,
      hora TEXT,
      convenio TEXT,
      conta TEXT,
      data_entrega DATE,
      atendimento TEXT,
      paciente TEXT,
      codigo TEXT,
      procedimento TEXT,
      qtd NUMERIC,
      valor_lancado NUMERIC(14,2) NOT NULL DEFAULT 0,
      valor_pago NUMERIC(14,2),
      diferenca NUMERIC(14,2),
      espelho TEXT,
      doc_espelho TEXT,
      data_pagamento DATE,
      status TEXT,
      observacao TEXT
    )`);
    await db.query(`CREATE INDEX IF NOT EXISTS lancamentos_por_prestador ON lancamentos (prestador_id, competencia)`);
    // Fluxo do recurso do lançamento (Gustavo 10/12/2026): RECURSO -> RECURSO REALIZADO (data) -> RECURSO PAGO / RECURSO NEGADO.
    await db.query(`ALTER TABLE lancamentos ADD COLUMN IF NOT EXISTS recurso_data DATE`);
    await db.query(`ALTER TABLE lancamentos ADD COLUMN IF NOT EXISTS recurso_valor_pago NUMERIC(14,2)`);
    await db.query(`ALTER TABLE lancamentos ADD COLUMN IF NOT EXISTS recurso_data_pagamento DATE`);
    // Aba "Cirurgias" (Willian 30/12/2026; NILBERTO): cirurgias de hospital com a situação (PENDENTE DE FATURAMENTO,
    // REPASSE, FATURADO + status do faturamento...). Vem do sync/cirurgias_nilberto.py (planilha mestre + controle);
    // cada envio troca todas as linhas do prestador. A aba só aparece para quem tem linhas aqui.
    await db.query(`CREATE TABLE IF NOT EXISTS cirurgias (
      id BIGSERIAL PRIMARY KEY,
      prestador_id INT NOT NULL REFERENCES prestadores(id) ON DELETE CASCADE,
      data DATE NOT NULL,
      hora TEXT,
      hospital TEXT,
      paciente TEXT,
      convenio TEXT,
      procedimento TEXT,
      funcao TEXT,
      cirurgiao TEXT,
      situacao TEXT NOT NULL,
      status_fat TEXT,
      detalhe TEXT,
      lote TEXT,
      guia TEXT,
      faturado NUMERIC(14,2) NOT NULL DEFAULT 0,
      recebido NUMERIC(14,2) NOT NULL DEFAULT 0,
      glosado NUMERIC(14,2) NOT NULL DEFAULT 0,
      data_pagamento DATE
    )`);
    await db.query(`CREATE INDEX IF NOT EXISTS cirurgias_por_prestador ON cirurgias (prestador_id, data)`);
    // Valor do REPASSE calculado pela tabela do convênio (Willian 30/12/2026): valor, tabela usada e nota do cálculo.
    await db.query(`ALTER TABLE cirurgias ADD COLUMN IF NOT EXISTS repasse_valor NUMERIC(14,2)`);
    await db.query(`ALTER TABLE cirurgias ADD COLUMN IF NOT EXISTS repasse_tabela TEXT`);
    await db.query(`ALTER TABLE cirurgias ADD COLUMN IF NOT EXISTS repasse_nota TEXT`);
    // Uma linha por CÓDIGO (Willian 30/12/2026): cirurgia_id agrupa as linhas da mesma cirurgia (contagem por cirurgia, não por linha).
    await db.query(`ALTER TABLE cirurgias ADD COLUMN IF NOT EXISTS codigo TEXT`);
    await db.query(`ALTER TABLE cirurgias ADD COLUMN IF NOT EXISTS cirurgia_id TEXT`);
    await db.query(`ALTER TABLE cirurgias ADD COLUMN IF NOT EXISTS ordem INT`);
    await db.query(`CREATE TABLE IF NOT EXISTS sincronizacoes (
      prestador_id INT NOT NULL REFERENCES prestadores(id) ON DELETE CASCADE,
      convenio TEXT NOT NULL,
      linhas INT NOT NULL,
      arquivo TEXT,
      arquivo_modificado TIMESTAMPTZ,
      quando TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (prestador_id, convenio)
    )`);
    // Chamados abertos no portal Bradesco Referenciado (Willian 26-27/11/2026): lote com prazo de
    // pagamento vencido e paciente sem pagamento. Vem do "CHAMADOS BRADESCO.json" da pasta do
    // prestador (sync/sincronizar.py); cada sincronização da planilha troca os chamados dela.
    await db.query(`CREATE TABLE IF NOT EXISTS chamados (
      prestador_id INT NOT NULL REFERENCES prestadores(id) ON DELETE CASCADE,
      fonte TEXT NOT NULL,
      lote TEXT NOT NULL,
      chamado TEXT NOT NULL,
      aberto_em DATE,
      protocolo TEXT,
      guias_pendentes JSONB NOT NULL DEFAULT '[]'::jsonb,
      situacao TEXT,
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (prestador_id, fonte, lote)
    )`);
    // Envio grande da sincronização chega em partes (limite de 4,5 MB por
    // requisição na Vercel); as partes ficam aqui até a última montar tudo.
    await db.query(`CREATE TABLE IF NOT EXISTS sync_partes (
      envio TEXT NOT NULL,
      parte INT NOT NULL,
      prestador_id INT NOT NULL REFERENCES prestadores(id) ON DELETE CASCADE,
      fonte TEXT NOT NULL,
      linhas JSONB NOT NULL,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (envio, parte)
    )`);
    // PDFs do prestador: protocolos de envio, documentos de repasse e espelhos/
    // demonstrativos de pagamento dos convênios (sync/importar_espelhos.py).
    // Excluir não apaga a linha (fica quem excluiu e quando), só o PDF.
    await db.query(`CREATE TABLE IF NOT EXISTS documentos (
      id SERIAL PRIMARY KEY,
      prestador_id INT NOT NULL REFERENCES prestadores(id),
      categoria TEXT NOT NULL CHECK (categoria IN ('protocolo','repasse','espelho')),
      convenio TEXT NOT NULL DEFAULT '',
      competencia CHAR(7) NOT NULL,
      numero TEXT NOT NULL DEFAULT '',
      data_envio DATE,
      previsao_pagamento DATE,
      tipo TEXT NOT NULL DEFAULT '',
      observacao TEXT NOT NULL DEFAULT '',
      nome_original TEXT NOT NULL,
      tamanho INT NOT NULL,
      chave TEXT,
      enviado_por INT REFERENCES usuarios(id),
      criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
      excluido_em TIMESTAMPTZ,
      excluido_por INT REFERENCES usuarios(id)
    )`);
    await db.query(`CREATE INDEX IF NOT EXISTS documentos_por_prestador ON documentos (prestador_id, categoria, competencia)`);
    await db.query(`ALTER TABLE documentos ADD COLUMN IF NOT EXISTS medico TEXT NOT NULL DEFAULT ''`);
    // Banco criado antes de existir a categoria 'espelho' (23/11/2026): troca a regra uma vez só.
    const [regra] = await db.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'documentos_categoria_check'`);
    if (regra && !regra.def.includes('espelho')){
      await db.query(`ALTER TABLE documentos DROP CONSTRAINT documentos_categoria_check`);
      await db.query(`ALTER TABLE documentos ADD CONSTRAINT documentos_categoria_check CHECK (categoria IN ('protocolo','repasse','espelho'))`);
    }

    // Primeiro acesso da equipe: se ainda não existe ninguém da Faturas,
    // cria a conta com ADMIN_LOGIN / ADMIN_SENHA (variáveis de ambiente).
    const senhaAdmin = process.env.ADMIN_SENHA;
    if (senhaAdmin){
      const [{ n }] = await db.query(`SELECT count(*)::int AS n FROM usuarios WHERE perfil = 'faturas'`);
      if (n === 0){
        const login = normalizarLogin(process.env.ADMIN_LOGIN || 'admin');
        const salt = crypto.randomBytes(16).toString('hex');
        const hash = await hashSenha(senhaAdmin, salt);
        await db.query(
          `INSERT INTO usuarios (login, nome, perfil, salt, hash) VALUES ($1, $2, 'faturas', $3, $4)
           ON CONFLICT (login) DO NOTHING`,
          [login, process.env.ADMIN_NOME || 'Faturas Med', salt, hash]
        );
      }
    }
    return db;
  })();
  esquemaPronto.catch(() => { esquemaPronto = null; });
  return esquemaPronto;
}

// ---------------------------------------------------------------- senhas e sessão

function hashSenha(senha, salt){
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(senha), salt, 64, (err, chave) => err ? reject(err) : resolve(chave.toString('hex')));
  });
}

async function conferirSenha(senha, salt, hashGuardado){
  const a = Buffer.from(await hashSenha(senha, salt), 'hex');
  const b = Buffer.from(hashGuardado, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function normalizarLogin(login){
  return String(login || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9._-]/g, '');
}

function hashToken(token){
  return crypto.createHash('sha256').update(token).digest('hex');
}

const COOKIE = 'ap_sessao';

function lerCookies(req){
  const saida = {};
  String(req.headers.cookie || '').split(';').forEach(par => {
    const i = par.indexOf('=');
    if (i > 0) saida[par.slice(0, i).trim()] = decodeURIComponent(par.slice(i + 1).trim());
  });
  return saida;
}

function ehHttps(req){
  return String(req.headers['x-forwarded-proto'] || '').includes('https');
}

async function abrirSessao(req, res, usuarioId){
  const db = await prepararBanco();
  const token = crypto.randomBytes(32).toString('hex');
  await db.query(
    `INSERT INTO sessoes (token_hash, usuario_id, expira_em) VALUES ($1, $2, now() + ($3 || ' hours')::interval)`,
    [hashToken(token), usuarioId, String(HORAS_SESSAO)]
  );
  // Aproveita para limpar sessões vencidas.
  await db.query(`DELETE FROM sessoes WHERE expira_em < now()`);
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${HORAS_SESSAO * 3600}${ehHttps(req) ? '; Secure' : ''}`);
}

async function fecharSessao(req, res){
  const token = lerCookies(req)[COOKIE];
  if (token){
    const db = await prepararBanco();
    await db.query(`DELETE FROM sessoes WHERE token_hash = $1`, [hashToken(token)]);
  }
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${ehHttps(req) ? '; Secure' : ''}`);
}

async function usuarioDaSessao(req){
  const token = lerCookies(req)[COOKIE];
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const db = await prepararBanco();
  const linhas = await db.query(
    `SELECT u.id, u.login, u.nome, u.perfil, u.prestador_id, p.nome AS prestador_nome
       FROM sessoes s
       JOIN usuarios u ON u.id = s.usuario_id
       LEFT JOIN prestadores p ON p.id = u.prestador_id
      WHERE s.token_hash = $1 AND s.expira_em > now() AND u.ativo
        AND (u.perfil = 'faturas' OR (u.perfil = 'prestador' AND p.ativo))`,
    [hashToken(token)]
  );
  return linhas[0] || null;
}

// Devolve o usuário logado ou responde 401/403 e devolve null.
// perfil: um perfil ou lista de perfis aceitos.
async function exigirUsuario(req, res, perfil){
  const u = await usuarioDaSessao(req);
  if (!u){ responder(res, 401, { erro: 'Sua sessão terminou. Entre de novo.' }); return null; }
  const aceitos = perfil ? [].concat(perfil) : null;
  if (aceitos && !aceitos.includes(u.perfil)){ responder(res, 403, { erro: 'Este acesso não permite essa ação.' }); return null; }
  return u;
}

// ---------------------------------------------------------------- requisição / resposta

function parametros(req){
  return new URL(req.url, 'http://local').searchParams;
}

function lerCorpo(req, limite){
  // Na Vercel o corpo já vem lido em req.body (Buffer para
  // application/octet-stream, objeto para JSON, string para texto) e o
  // fluxo não pode mais ser lido. No PC (dev-server) req.body não existe.
  let pronto;
  try { pronto = req.body; } catch { pronto = undefined; }
  if (pronto !== undefined && pronto !== null){
    const buf = Buffer.isBuffer(pronto) ? pronto
      : typeof pronto === 'string' ? Buffer.from(pronto, 'utf8')
      : Buffer.from(JSON.stringify(pronto), 'utf8');
    if (buf.length > limite) return Promise.reject(Object.assign(new Error('grande'), { codigo: 'GRANDE' }));
    return Promise.resolve(buf);
  }
  return new Promise((resolve, reject) => {
    const partes = [];
    let total = 0;
    let estourou = false;
    req.on('data', parte => {
      if (estourou) return;
      total += parte.length;
      if (total > limite){ estourou = true; reject(Object.assign(new Error('grande'), { codigo: 'GRANDE' })); return; }
      partes.push(parte);
    });
    req.on('end', () => { if (!estourou) resolve(Buffer.concat(partes)); });
    req.on('error', reject);
  });
}

async function lerJson(req){
  try { if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body; } catch {}
  // A sincronização manda planilhas inteiras: o limite é maior que o dos formulários.
  const corpo = await lerCorpo(req, 20 * 1024 * 1024);
  if (!corpo.length) return {};
  try { return JSON.parse(corpo.toString('utf8')); } catch { return {}; }
}

function responder(res, status, dados){
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(dados));
}

// Envolve a rota: qualquer erro inesperado vira 500 com mensagem simples
// (o detalhe vai só para o log).
function rota(fn){
  return async (req, res) => {
    try { await fn(req, res); }
    catch (e){
      console.error(e);
      if (!res.headersSent) responder(res, 500, { erro: 'Algo deu errado no servidor. Tente de novo em instantes.' });
    }
  };
}

// ---------------------------------------------------------------- PDFs

const usaBlob = () => !!process.env.BLOB_READ_WRITE_TOKEN;

// Competência AAAA-MM válida?
const ehCompetencia = c => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(c || ''));

async function guardarPdf(chave, conteudo){
  if (usaBlob()){
    const { put } = require('@vercel/blob');
    const r = await put(chave, conteudo, { access: 'private', contentType: 'application/pdf', addRandomSuffix: true });
    return r.pathname;
  }
  const destino = path.join(PASTA_LOCAL, 'arquivos', chave);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, conteudo);
  return chave;
}

async function lerPdf(chave){
  if (usaBlob()){
    const { get } = require('@vercel/blob');
    const r = await get(chave, { access: 'private' });
    if (!r || r.statusCode !== 200) return null;
    return Buffer.from(await new Response(r.stream).arrayBuffer());
  }
  const origem = path.join(PASTA_LOCAL, 'arquivos', chave);
  return fs.existsSync(origem) ? fs.readFileSync(origem) : null;
}

// Confere se o PDF existe no armazenamento e devolve { size }.
async function infoPdf(chave){
  if (usaBlob()){
    const { head } = require('@vercel/blob');
    try { const r = await head(chave); return r ? { size: r.size } : null; }
    catch { return null; }
  }
  const origem = path.join(PASTA_LOCAL, 'arquivos', chave);
  return fs.existsSync(origem) ? { size: fs.statSync(origem).size } : null;
}

async function apagarPdfs(chaves){
  if (!chaves.length) return;
  if (usaBlob()){
    const { del } = require('@vercel/blob');
    await del(chaves);
    return;
  }
  for (const chave of chaves){
    try { fs.unlinkSync(path.join(PASTA_LOCAL, 'arquivos', chave)); } catch {}
  }
}

function ehPdf(conteudo){
  return conteudo.length > 5 && conteudo.subarray(0, 1024).includes(Buffer.from('%PDF-'));
}

// ---------------------------------------------------------------- dias úteis e previsão de pagamento

function pascoa(ano){
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return new Date(Date.UTC(ano, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1));
}

// Feriados nacionais + Carnaval (seg/ter), Sexta-feira Santa e Corpus Christi.
function feriados(ano){
  const iso = d => d.toISOString().slice(0, 10);
  const p = pascoa(ano), mais = n => iso(new Date(p.getTime() + n * 864e5));
  const fixos = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'].map(x => `${ano}-${x}`);
  return new Set([...fixos, mais(-48), mais(-47), mais(-2), mais(60)]);
}

function ultimoDiaUtil(ano, mes){
  const fer = feriados(ano);
  for (let d = new Date(Date.UTC(ano, mes, 0)); ; d = new Date(d.getTime() - 864e5)){
    const dia = d.getUTCDay();
    if (dia !== 0 && dia !== 6 && !fer.has(d.toISOString().slice(0, 10))) return d.toISOString().slice(0, 10);
  }
}

function regraPrevisao(convenio){
  const c = String(convenio || '').toUpperCase();
  if (REGRAS_PREVISAO[c]) return REGRAS_PREVISAO[c];
  const chave = Object.keys(REGRAS_PREVISAO).find(k => c.startsWith(k + ' ') || c.startsWith(k + ' -'));
  return chave ? REGRAS_PREVISAO[chave] : null;
}

// Previsão sugerida (AAAA-MM-DD) ou null se o convênio não tem regra / faltam dados.
// tipo = tipo de guia do lote (CONSULTA, SADT, HONORÁRIO), usado nas regras por_tipo.
function sugerirPrevisao({ convenio, data_envio, competencia, tipo }){
  const r = regraPrevisao(convenio);
  if (!r) return null;
  if (r.tipo === 'dias_apos_envio'){
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data_envio || ''))) return null;
    const t = String(tipo || '').toUpperCase();
    const dias = r.por_tipo && r.por_tipo[t] != null ? r.por_tipo[t] : r.dias;
    return new Date(Date.parse(data_envio + 'T00:00:00Z') + dias * 864e5).toISOString().slice(0, 10);
  }
  if (r.tipo === 'dia_fixo_mes_seguinte'){
    if (!ehCompetencia(competencia)) return null;
    let ano = Number(competencia.slice(0, 4)), mes = Number(competencia.slice(5, 7)) + 1;
    if (mes === 13){ mes = 1; ano += 1; }
    return `${ano}-${String(mes).padStart(2, '0')}-${String(r.dia).padStart(2, '0')}`;
  }
  if (r.tipo === 'ultimo_dia_util_mes_seguinte'){
    if (!ehCompetencia(competencia)) return null;
    let ano = Number(competencia.slice(0, 4)), mes = Number(competencia.slice(5, 7)) + 1;
    if (mes === 13){ mes = 1; ano += 1; }
    return ultimoDiaUtil(ano, mes);
  }
  return null;
}

function hojeBrasil(){
  // en-CA formata como AAAA-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

module.exports = {
  LIMITE_PDF, LIMITE_PDF_DIRETO, CONVENIOS_PRESTADOR, TIPOS_REPASSE, slug, ehCompetencia, abasExtras, abasDoPrestador, opcoesPrestador, PERSONALIZACAO, PROCEDIMENTOS_GUIA, tipoProcedimentoGuia, codigosForaDaRegra, resumirAtendimentos,
  REGRAS_PREVISAO, sugerirPrevisao, ultimoDiaUtil,
  prepararBanco, hashSenha, conferirSenha, normalizarLogin,
  abrirSessao, fecharSessao, usuarioDaSessao, exigirUsuario,
  parametros, lerCorpo, lerJson, responder, rota,
  guardarPdf, lerPdf, infoPdf, apagarPdfs, ehPdf, hojeBrasil,
  uploadDireto: usaBlob,
};
