// Área do Prestador (médico/clínica cliente da Faturas Med) e a aba
// "Prestadores" da equipe. Usa os utilitários de js/app.js (window.CF).
(function(){
  'use strict';

  const CF = () => window.CF;
  const $ = (s, r) => CF().$(s, r);
  const $$ = (s, r) => CF().$$(s, r);
  const h = s => CF().h(s);

  const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const dinheiro = v => moeda.format(Number(v) || 0);
  const dinheiroCurto = v => {
    const n = Number(v) || 0;
    if (Math.abs(n) >= 1e6) return `R$ ${(n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
    if (Math.abs(n) >= 1e3) return `R$ ${(n / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`;
    return `R$ ${n.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`;
  };
  const pct = v => `${(Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  const compBR = c => c ? `${c.slice(5, 7)}/${c.slice(0, 4)}` : '';
  const compNome = c => c ? `${CF().MESES[Number(c.slice(5, 7)) - 1]} de ${c.slice(0, 4)}` : 'Todas as competências';
  const dataBR = iso => CF().dataBR(iso);

  const SITUACOES = {
    pago: { nome: 'Pago', classe: 'pago' },
    parcial: { nome: 'Parcial', classe: 'parcial' },
    glosado: { nome: 'Glosado', classe: 'glosado' },
    aguardando: { nome: 'Aguardando', classe: 'aguardando' },
    // Gustavo 26/11: linha com STATUS "ATENÇÃO" na planilha (glosa que a equipe está analisando para recorrer).
    analise: { nome: 'Glosado - Em análise para recurso', classe: 'analise' },
    // Gustavo 26/11: glosa acatada e situação atual do recurso (histórico da guia em Faturas).
    acatada: { nome: 'Acatado', classe: 'acatada' },
    rec_analise: { nome: 'Recurso em análise', classe: 'analise' },
    rec_negado: { nome: 'Recurso negado', classe: 'glosado' },
    rec_recebido: { nome: 'Recurso recebido', classe: 'pago' },
    rec_parcial: { nome: 'Recurso aceito em parte', classe: 'parcial' },
    rec_a_receber: { nome: 'Recurso acatado, a receber', classe: 'aguardando' },
    // Opção statusPlanilha (Gustavo 09/12, OXIGENIO): situação = STATUS da planilha.
    recursado: { nome: 'Recursado', classe: 'recursado' },
    repasse: { nome: 'Aguardando repasse', classe: 'aguardando' },
    // Willian 30/12/2026 (NILBERTO): glosa ainda sem tratativa = STATUS "AGUARDANDO ATUALIZAÇÃO" na planilha
    atualizacao: { nome: 'Aguardando atualização', classe: 'aguardando' },
  };
  // Situação mostrada na linha (selo): a calculada pelos valores, refinada pelo STATUS da planilha —
  // ATENÇÃO = em análise para recurso; ACATADO = glosa acatada; recurso (RECURSADO DIA ..., RECURSO
  // RECEBIDO/NEGADO, STATUS INICIAL RECURSADO, resposta no XML) = situação atual do recurso. Mesmas regras
  // da aba Recursos (api/_lotes.js, classificarRecurso). Gustavo 26/11.
  const semAcentoSt = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
  const r2 = v => Math.round((Number(v) || 0) * 100) / 100;
  function recursoDaLinha(l){
    const st = semAcentoSt(l.status), ini = semAcentoSt(l.status_inicial);
    const rec = Math.max(Number(l.recebido) || 0, 0), glo = Math.max(Number(l.glosado) || 0, 0);
    const temXml = l.recurso_recursado !== null && l.recurso_recursado !== undefined;
    if (st.startsWith('ACATAD')) return { sit: 'acatada', glosa: r2(glo) };
    if (st.startsWith('ATENCAO') || st.startsWith('RECURSO PRONTO')) return glo > 0.005 ? { sit: 'analise', glosa: r2(glo) } : null;
    if (st.startsWith('RECURSADO')) return { sit: 'rec_analise', glosa: r2(glo), recursado: r2(glo) };
    if (st.startsWith('RECURSO RECEBIDO') || st.startsWith('RECURSO NEGADO') || ini.includes('RECURS')){
      const ac = st.includes('NEGADO') ? 0 : temXml ? Math.min(Math.max(Number(l.recurso_acatado) || 0, 0), rec) : rec;
      return { sit: ac < 0.005 ? 'rec_negado' : glo >= 0.005 ? 'rec_parcial' : 'rec_recebido', respondido: true, acatado: r2(ac), negado: r2(glo), original: r2(rec - ac), glosa: r2(ac + glo), recursado: r2(ac + glo) };
    }
    if (temXml && Number(l.recurso_recursado) > 0.005){
      // resposta do recurso já veio (XML), mas a baixa ainda não foi feita na planilha
      const recursado = glo > 0.005 ? Math.min(Number(l.recurso_recursado), glo) : Number(l.recurso_recursado);
      const ac = Math.min(Math.max(Number(l.recurso_acatado) || 0, 0), recursado);
      return { sit: ac < 0.005 ? 'rec_negado' : 'rec_a_receber', acatado: r2(ac), negado: r2(recursado - ac), glosa: r2(glo), recursado: r2(recursado) };
    }
    return null;
  }
  // Personalização do prestador (api/_lib.js, PERSONALIZACAO — Gustavo 27/11): cada comportamento novo só liga
  // para quem tem a opção; os outros prestadores ficam como antes.
  const OPC = () => (CF().estado.usuario && CF().estado.usuario.opcoes) || {};
  // Willian 26-27/11: guia ainda sem pagamento num lote com chamado aberto no Bradesco = "Chamado aberto nº X"
  // (laranja). Vale para toda guia aguardando do lote: a lista guias_pendentes do JSON nem sempre bate com a
  // planilha (guia já baixada lá ou pendente que não está na lista); chamado.guia_pendente vem só como informação.
  // Gustavo 09/12/2026: chamado com prazo de resposta (ex.: SulAmérica, até 14 dias) mostra "previsão de resposta"
  // com a data no lugar do "aguardando pagamento". O prazo vem na situação do chamado ("... resposta até dd/mm/aaaa").
  const prazoResposta = c => { const m = /resposta at[ée] (\d{2}\/\d{2}\/\d{4})/i.exec((c && c.situacao) || ''); return m ? m[1] : ''; };
  // Willian 22/12/2026: chamado refeito = "2º chamado aberto" / "3º chamado aberto" (situação do JSON), com a data do novo.
  const rotuloChamado = c => { const m = /^(\d+)\s*[ºo°]/i.exec((c && c.situacao) || ''); return m && Number(m[1]) > 1 ? `${m[1]}º chamado aberto` : 'Chamado aberto'; };
  const chamadoDaLinha = l => l.situacao === 'aguardando' && l.chamado && l.chamado.numero
    ? { nome: `${rotuloChamado(l.chamado)} nº ${l.chamado.numero}${/^\d+\s*[ºo°]/.test(l.chamado.situacao || '') && l.chamado.aberto_em ? ` · ${dataBR(l.chamado.aberto_em)}` : ''}${prazoResposta(l.chamado) ? ` · previsão de resposta ${prazoResposta(l.chamado)}` : ''}`, classe: 'chamado' } : null;
  // Opção statusPlanilha (Gustavo 09/12/2026, OXIGENIO): "o status que está na planilha é o que tem que estar no
  // sistema". Cada STATUS vira uma situação (chave de SITUACOES); STATUS vazio/desconhecido = a situação calculada.
  //   RECEBIDO/PAGO = Pago · FATURADO/ENVIADO/AGUARDANDO = Aguardando pagamento · AGUARDANDO REPASSE = Aguardando repasse
  //   ACATADO = Acatado · RECURSADO (DIA dd/mm/aaaa) = Recursado · ATENÇÃO/RECURSO PRONTO = Glosa em análise
  //   RECURSO RECEBIDO = Recurso recebido · RECURSO NEGADO = Recurso negado · PARCIAL = Parcial · GLOSADO = Glosado
  function statusDaLinha(l){
    const st = semAcentoSt(l.status);
    if (!st) return null;
    if (st.startsWith('RECURSO RECEBIDO')) return 'rec_recebido';
    if (st.startsWith('RECURSO NEGADO')) return 'rec_negado';
    if (st.startsWith('RECURSO PRONTO') || st.startsWith('ATENCAO')) return 'analise';
    if (st.startsWith('RECURSAD')) return 'recursado';
    if (st.startsWith('AGUARDANDO ATUALIZA')) return 'atualizacao';
    if (st.startsWith('ACATAD')) return 'acatada';
    if (st.startsWith('AGUARDANDO REPASSE')) return 'repasse';
    if (st.startsWith('FATURAD') || st.startsWith('AGUARDANDO') || st.startsWith('ENVIAD')) return 'aguardando';
    if (st.startsWith('RECEBID') || st.startsWith('PAGO')) return 'pago';
    if (st.startsWith('PARCIAL')) return 'parcial';
    if (st.startsWith('GLOSAD') || st.startsWith('NEGAD')) return 'glosado';
    return null;
  }
  const sitLinha = l => {
    if (semAcentoSt(l.status).startsWith('AGUARDANDO ATUALIZA')) return 'atualizacao';   // Willian 30/12/2026
    const sp = OPC().statusPlanilha ? statusDaLinha(l) : null;
    if (sp) return sp === 'aguardando' ? (chamadoDaLinha({ ...l, situacao: 'aguardando' }) || sp) : sp;
    const ch = chamadoDaLinha(l);
    if (ch) return ch;
    const o = OPC(), r = recursoDaLinha(l);
    if (!r) return l.situacao;
    if (r.sit === 'acatada') return o.acatadoComoAcatado ? 'acatada' : l.situacao;
    if (r.sit === 'analise') return o.atencaoEmAnalise ? 'analise' : l.situacao;
    return o.historicoGuia ? r.sit : l.situacao;
  };
  // Linha do tempo da guia (coluna Situação de Faturas): as etapas, com as datas que existirem.
  function historicoLinha(l){
    const r = OPC().historicoGuia ? recursoDaLinha(l) : null, etapas = [];
    const em = d => d ? ` em ${dataBR(d)}` : '';
    const motivo = l.motivo_glosa ? ` (${l.motivo_glosa})` : '';
    const valor = v => v >= 0.005 ? ` ${dinheiro(v)}` : '';
    const recursado = () => ({ t: `Recursado${valor(r.recursado)}${em(l.recurso_data)}${l.recurso_protocolo ? ` · protocolo ${l.recurso_protocolo}` : ''}` });
    const resposta = () => { if (l.resposta_operadora) etapas.push({ t: `Resposta do convênio: ${l.resposta_operadora}`, c: 'motivo' }); };
    if (!r){
      if (l.data_pagamento && l.situacao !== 'aguardando') etapas.push({ t: `pago em ${dataBR(l.data_pagamento)}` });
      if (l.motivo_glosa && (l.situacao === 'glosado' || l.situacao === 'parcial')) etapas.push({ t: l.motivo_glosa, c: 'motivo' });
      return etapas;
    }
    if (r.respondido){
      // linha baixada como recurso: o pagamento original (com a glosa) foi na DATA DO PAGAMENTO INICIAL,
      // a resposta do recurso na DATA PAGAMENTO
      if (r.original >= 0.005) etapas.push({ t: `Pago ${dinheiro(r.original)}${em(l.data_pagamento_inicial)}` });
      etapas.push({ t: `Glosado${valor(r.glosa)}${em(l.data_pagamento_inicial)}${motivo}`, c: 'motivo' });
      etapas.push(recursado());
      if (r.sit === 'rec_negado') etapas.push({ t: `Recurso negado${em(l.data_pagamento)}`, c: 'neg' });
      else if (r.sit === 'rec_recebido') etapas.push({ t: `Recurso recebido ${dinheiro(r.acatado)}${em(l.data_pagamento)}`, c: 'pos' });
      else etapas.push({ t: `Recurso aceito em parte: recebido ${dinheiro(r.acatado)}${em(l.data_pagamento)}, negado ${dinheiro(r.negado)}`, c: 'pos' });
      resposta();
      return etapas;
    }
    if (l.recebido >= 0.005 && l.data_pagamento) etapas.push({ t: `Pago ${dinheiro(l.recebido)} em ${dataBR(l.data_pagamento)}` });
    etapas.push({ t: `Glosado${valor(r.glosa)}${em(l.data_pagamento)}${motivo}`, c: 'motivo' });
    if (r.sit === 'acatada') etapas.push({ t: 'Glosa acatada (aceita, sem recurso)' });
    else if (r.sit === 'analise') etapas.push({ t: 'Em análise para recurso' });
    else {
      etapas.push(recursado());
      if (r.sit === 'rec_analise') etapas.push({ t: 'Recurso em análise (aguardando resposta do convênio)' });
      else if (r.sit === 'rec_a_receber') etapas.push({ t: `Recurso acatado ${dinheiro(r.acatado)}, aguardando pagamento${r.negado >= 0.005 ? ` · negado ${dinheiro(r.negado)}` : ''}`, c: 'pos' });
      else etapas.push({ t: 'Recurso negado', c: 'neg' });
    }
    resposta();
    return etapas;
  }
  // statusPlanilha: etapas da guia pelo STATUS + crítica (MOTIVO DE GLOSA), justificativa e observação da planilha.
  const RECURSO_SP = ['recursado', 'rec_recebido', 'rec_negado'];
  // Cada etapa: { r: rótulo (negrito), t: texto, c: classe }. Gustavo 09/12: vai numa linha logo abaixo da guia.
  function historicoStatus(l, sp){
    const etapas = [], glo = Math.max(Number(l.glosado) || 0, 0);
    const em = d => d ? ` em ${dataBR(d)}` : '';
    const recurso = RECURSO_SP.includes(sp);
    // linha baixada como recurso (RECURSO RECEBIDO/NEGADO): a glosa foi no pagamento inicial, a resposta na DATA PAGAMENTO
    const dGlosa = recurso && l.data_pagamento_inicial ? l.data_pagamento_inicial : (sp === 'recursado' || !recurso ? l.data_pagamento : null);
    if (sp === 'parcial' && l.data_pagamento) etapas.push({ r: 'Pago', t: `${dinheiro(l.recebido)}${em(l.data_pagamento)}` });
    if (['acatada', 'analise', 'parcial', 'glosado'].concat(RECURSO_SP).includes(sp) && (glo >= 0.005 || l.motivo_glosa || recurso))
      // recurso recebido: a glosa original = o que voltou no recurso (a planilha zera o glosado na baixa)
      etapas.push({ r: 'Glosado', t: `${(g => g >= 0.005 ? dinheiro(g) : '')(glo >= 0.005 ? glo : sp === 'rec_recebido' ? Math.max(Number(l.recebido) || 0, 0) : 0)}${em(dGlosa)}`.trim() });
    if (l.motivo_glosa) etapas.push({ r: 'Crítica', t: l.motivo_glosa, c: 'motivo' });
    if (sp === 'acatada') etapas.push({ r: 'Acatado', t: 'glosa aceita, sem recurso' });
    if (sp === 'analise') etapas.push({ r: 'Em análise', t: 'para recurso' });
    if (sp === 'atualizacao') etapas.push({ r: 'Aguardando atualização', t: 'glosa ainda sem tratativa' });
    if (recurso && (l.recurso_data || l.recurso_protocolo)) etapas.push({ r: 'Recursado', t: `${l.recurso_data ? dataBR(l.recurso_data) : ''}${l.recurso_protocolo ? ` · protocolo ${l.recurso_protocolo}` : ''}`.trim() });
    // recursoResumido (CLAUDIA LEMOS, Gustavo 11/12): do recurso só a data e o status da resposta (sem o texto enviado nem o da operadora)
    const resumido = OPC().recursoResumido && recurso;
    if (l.justificativa && !resumido) etapas.push({ r: sp === 'acatada' ? 'Por que foi acatado' : recurso ? 'Recurso' : 'Justificativa', t: l.justificativa });
    if (l.observacao && (!OPC().semObservacao || statusDaLinha(l) === 'acatada')) etapas.push({ r: recurso && !l.justificativa ? 'Recurso' : 'Observação', t: l.observacao });
    if (sp === 'recursado') etapas.push({ r: 'Resposta', t: 'aguardando o convênio' });
    if (sp === 'rec_recebido') etapas.push({ r: 'Recurso recebido', t: `${dinheiro(l.recebido)}${em(l.data_pagamento)}`, c: 'pos' });
    if (sp === 'rec_negado') etapas.push({ r: 'Recurso negado', t: em(l.data_pagamento).trim(), c: 'neg' });
    if (l.resposta_operadora && !resumido) etapas.push({ r: 'Resposta do convênio', t: l.resposta_operadora, c: 'motivo' });
    return etapas;
  }
  // Linha logo abaixo da guia, na largura toda da tabela, texto corrido (statusPlanilha — Gustavo 09/12; 11/12 também nas
  // tabelas de guias do lote, CLAUDIA LEMOS: a Situação fica só com o selo e o detalhe vai embaixo da guia).
  function linhaDetalheGuia(l, colunas){
    const sp = statusDaLinha(l);
    if (!sp || sp === 'pago' || sp === 'aguardando' || sp === 'repasse') return '';
    const e = historicoStatus(l, sp);
    if (!e.length) return '';
    return `
                <tr class="lt-obs"><td colspan="${colunas}"><div class="lt-obs-txt">${e.map(x => `<span class="${x.c || ''}"><b>${h(x.r)}${x.t ? ':' : ''}</b>${x.t ? ` ${h(x.t)}` : ''}</span>`).join('<i aria-hidden="true"> · </i>')}</div></td></tr>`;
  }
  function historicoHtml(l){
    const sp = OPC().statusPlanilha ? statusDaLinha(l) : null;
    if (sp){
      const e = historicoStatus(l, sp);
      if (!e.length) return '';
      return `<ol class="historico">${e.map(x => `<li class="${x.c || ''}">${h(x.r)}${x.t ? `: ${h(x.t)}` : ''}</li>`).join('')}</ol>`;
    }
    const e = historicoLinha(l);
    if (!e.length) return '';
    if (!OPC().historicoGuia || !recursoDaLinha(l)) return e.map(x => x.c === 'motivo' ? `<small class="motivo">${h(x.t)}</small>` : `<small class="quando bloco">${h(x.t)}</small>`).join('');
    return `<ol class="historico">${e.map(x => `<li class="${x.c || ''}">${h(x.t)}</li>`).join('')}</ol>`;
  }
  const TIPO_NOME = { 'CONSULTA': 'Consulta', 'SADT': 'SADT', 'HONORÁRIO': 'Honorário (GIH)', 'INTERNAÇÃO': 'Internação', 'OUTROS': 'Outros' };
  const tipoNome = t => TIPO_NOME[t] || t;
  // Faturas por convênio (opção faturasPorConvenio): ordem dos convênios no mês e dos tipos dentro do convênio.
  const ORDEM_CONVENIO = ['MACAÉ', 'INTERC', 'NACIONAL'];
  const ORDEM_TIPO = ['CONSULTA', 'SADT', 'HONORÁRIO'];
  const CONVENIO_NOME = { 'UNIMED MACAÉ': 'Unimed Macaé', 'UNIMED INTERCÂMBIO': 'Unimed Intercâmbio', 'UNIMED NACIONAL': 'Unimed Nacional', 'UNIMED INTER': 'Unimed Intercâmbio', 'UNIMED INTERCÂMBIO ESTADUAL': 'Unimed Intercâmbio Estadual', 'UNIMED INTERCÂMBIO NACIONAL': 'Unimed Intercâmbio Nacional', 'UNIMED': 'Unimed','BRADESCO SAÚDE': 'Bradesco Saúde', 'BRADESCO OPERADORA': 'Bradesco Operadora', 'MEDISERVICE': 'Mediservice', 'SULAMÉRICA': 'SulAmérica', 'PETROBRÁS': 'Petrobras' };

  // Estado da Área do Prestador (zera a cada login).
  let P = null;
  function novoEstado(){
    return { usuario: CF().estado.usuario.id, painel: null, atualizado: null, comp: null, convenio: '', faturas: {}, filtroSit: '', busca: '', docs: {},
      medico: '', medicos: [], semMedico: false, aba: 'painel', abertos: new Set(), fechados: new Set(), tipo: '', porTipo: [],
      recursos: null, lanc: null, lancAbertos: new Set(), cir: null, cirComp: '', cirSit: '', cirConv: '', cirHosp: '' };
  }

  // ================================================================ PORTAL DO PRESTADOR
  async function portal(caixa, aba){
    if (!P || P.usuario !== CF().estado.usuario.id) P = novoEstado();
    P.aba = aba || 'painel';
    caixa.innerHTML = `<div class="portal" id="portal"><div class="carregando">Carregando…</div></div>`;
    try {
      if (!P.painel){
        const r = await CF().api(`/api/prestador?acao=painel${qMedico()}`);
        P.painel = r.linhas; P.atualizado = r.atualizado_em; P.proximos = r.proximos || []; P.hoje = r.hoje; P.porTipo = r.por_tipo || []; P.porProc = r.por_procedimento || null;
        P.medicos = r.medicos || []; P.semMedico = !!r.sem_medico;
        const comps = competencias();
        if (P.comp === null) P.comp = comps[0] || '';
      }
    } catch (e){ $('#portal').innerHTML = `<div class="vazio"><strong>Não deu para carregar</strong>${h(e.message)}</div>`; return; }
    if (aba === 'faturas') return telaFaturas();
    if (aba === 'resumo') return telaResumo();
    if (aba === 'lotes') return telaLotes($('#portal'));
    if (aba === 'recursos') return telaRecursos($('#portal'));
    if (aba === 'lancamentos') return telaLancamentos();
    if (aba === 'cirurgias') return telaCirurgias();
    if (aba === 'protocolos') return telaDocumentos('protocolo');
    if (aba === 'espelhos') return telaDocumentos('espelho');
    if (aba === 'repasses') return telaDocumentos('repasse');
    return telaPainel();
  }

  const competencias = () => Array.from(new Set(P.painel.map(l => l.competencia))).sort().reverse();
  // Painel e Resumo com painelTipos (MARCELO RAPOSO, Gustavo 10/12): só os meses que têm esses tipos (sem meses zerados).
  const competenciasPainel = () => OPC().painelTipos
    ? Array.from(new Set((P.porTipo || []).filter(l => OPC().painelTipos.includes(l.tipo)).map(l => l.competencia))).sort().reverse()
    : competencias();
  const conveniosDoPainel = () => Array.from(new Set(P.painel.map(l => l.convenio))).sort();

  function somarTipo(linhas){
    const t = { faturado: 0, recebido: 0, glosado: 0, acatado: 0, a_receber: 0, guias: 0 };
    linhas.forEach(l => { for (const k in t) t[k] += Number(l[k]) || 0; });
    return t;
  }

  function somar(linhas){
    const t = { faturado: 0, recebido: 0, glosado: 0, a_receber: 0, guias: 0, procedimentos: 0 };
    linhas.forEach(l => { for (const k in t) t[k] += Number(l[k]) || 0; });
    t.pct_glosa = t.faturado > 0 ? (t.glosado / t.faturado) * 100 : 0;
    return t;
  }

  // Médico dentro da clínica (Azul, CAEM…): '' = tudo junto, '-' = sem médico, NOME = só ele.
  const qMedico = () => P.medico ? `&medico=${encodeURIComponent(P.medico)}` : '';
  const nomeMedico = m => m === '-' ? 'Sem executante informado' : (m || 'Todos os executantes');
  function seletorMedico(id){
    if (!P.medicos.length) return '';
    return `
        <label class="campo"><span>Executante</span>
          <select id="${id}">
            <option value="" ${P.medico === '' ? 'selected' : ''}>Todos (clínica inteira)</option>
            ${P.medicos.map(m => `<option value="${h(m)}" ${m === P.medico ? 'selected' : ''}>${h(m)}</option>`).join('')}
            ${P.semMedico ? `<option value="-" ${P.medico === '-' ? 'selected' : ''}>Sem executante informado</option>` : ''}
          </select>
        </label>`;
  }
  function trocarMedico(v){
    P.medico = v; P.painel = null; P.faturas = {}; P.docs = {};
    CF().irParaAba(P.aba);
  }

  function filtros({ todas = true, resumo = true } = {}){
    const comps = P.aba === 'faturas' ? competencias() : competenciasPainel();
    return `
      <div class="filtros-portal">
        <label class="campo"><span>Competência</span>
          <select id="f-comp">
            ${todas ? `<option value="" ${P.comp === '' ? 'selected' : ''}>Todas</option>` : ''}
            ${comps.map(c => `<option value="${c}" ${c === P.comp ? 'selected' : ''}>${compBR(c)}</option>`).join('')}
          </select>
        </label>
        <label class="campo"><span>Convênio</span>
          <select id="f-conv">
            <option value="">Todos</option>
            ${conveniosDoPainel().map(c => `<option value="${h(c)}" ${c === P.convenio ? 'selected' : ''}>${h(c)}</option>`).join('')}
          </select>
        </label>
        ${seletorMedico('f-med')}
        ${resumo ? `<button type="button" class="botao primario" id="btn-resumo">Ver resumo</button>` : ''}
      </div>`;
  }

  function ligarFiltros(aoMudar){
    $('#f-comp').onchange = ev => { P.comp = ev.target.value; aoMudar(); };
    $('#f-conv').onchange = ev => { P.convenio = ev.target.value; aoMudar(); };
    const fm = $('#f-med');
    if (fm) fm.onchange = ev => trocarMedico(ev.target.value);
    const b = $('#btn-resumo');
    if (b) b.onclick = () => { if (!P.comp) P.comp = competenciasPainel()[0]; CF().irParaAba('resumo'); };
  }

  function cabecalho(titulo, sub, extra){
    return `
      <div class="portal-cabeca">
        <div>
          <h2>${h(titulo)}</h2>
          ${sub ? `<p>${sub}</p>` : ''}
        </div>
        ${extra || ''}
      </div>`;
  }

  // ---------------------------------------------------------------- cartões por tipo de guia (opção cartoesTipo)
  // Gustavo 10/12/2026 (MARCELO RAPOSO): Consulta, SADT e Honorário (GIH) em cartões clicáveis no padrão dos
  // cartões da aba Lotes Bradesco. Faturado em destaque; embaixo recebido, glosado (com o acatado) e a receber.
  const TIPOS_CARTAO = [['CONSULTA', 'Consulta'], ['SADT', 'SADT'], ['HONORÁRIO', 'Honorário (GIH)']];
  function cartaoTipo(k, rotulo, t, ativo, dica){
    const sub = [`${t.guias} guia${t.guias === 1 ? '' : 's'}`, `recebido ${dinheiro(t.recebido)}`,
      `glosado ${dinheiro(t.glosado)}${t.acatado >= 0.005 ? ` (acatado ${dinheiro(t.acatado)})` : ''}`, `a receber ${dinheiro(t.a_receber)}`].join(' · ');
    return cartao(rotulo, dinheiro(t.faturado), sub, k ? 'tipo-guia' : 'faturado').replace('<div class="cartao ',
      `<div role="button" tabindex="0" data-tipo-cartao="${h(k)}" title="${h(dica)}" aria-pressed="${ativo ? 'true' : 'false'}" class="cartao clicavel ${ativo ? 'ativo ' : ''}`);
  }
  function ligarCartoesTipo(caixa, ir){
    $$('[data-tipo-cartao]', caixa).forEach(c => {
      c.onclick = () => ir(c.dataset.tipoCartao);
      c.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); ir(c.dataset.tipoCartao); } };
    });
  }

  // ---------------------------------------------------------------- painel
  function telaPainel(){
    const caixa = $('#portal');
    // painelTipos (Gustavo 10/12/2026, MARCELO RAPOSO): o Painel conta SÓ esses tipos de guia (Honorário/GIH);
    // consulta e SADT ficam só na aba Faturas. Números de por_tipo (/api/prestador?acao=painel), mesmo formato.
    const soTipos = OPC().painelTipos;
    const basePainel = soTipos ? (P.porTipo || []).filter(l => soTipos.includes(l.tipo)) : P.painel;
    if (soTipos && P.comp && !competenciasPainel().includes(P.comp)) P.comp = competenciasPainel()[0] || '';
    if (!basePainel.length){
      caixa.innerHTML = cabecalho('Painel', '') + `<div class="painel vazio"><strong>Ainda não há faturamento aqui</strong>Os números aparecem assim que a Faturas Med sincronizar as suas planilhas.</div>`;
      return;
    }
    const doConv = basePainel.filter(l => !P.convenio || l.convenio === P.convenio);
    const sel = doConv.filter(l => !P.comp || l.competencia === P.comp);
    const t = somar(sel);
    const atualizado = P.atualizado ? `Atualizado em ${h(CF().quandoBR(P.atualizado))}.` : '';
    // Gustavo 24/11: com "Todos" os convênios, a divisão por convênio + o total fica logo abaixo dos cartões
    const secaoConvenios = `
      <section class="painel">
        <div class="bloco-titulo"><h3>Por convênio · ${h(compNome(P.comp))}</h3></div>
        ${tabelaConvenios(sel)}
      </section>`;
    caixa.innerHTML = `
      ${cabecalho('Painel', `${soTipos ? h(soTipos.map(tipoNome).join(', ')) + ' · ' : ''}${h(compNome(P.comp))}${P.convenio ? ' · ' + h(P.convenio) : ''}${P.medico ? ' · ' + h(nomeMedico(P.medico)) : ''}. ${atualizado}`, filtros())}
      <div class="cartoes">
        ${cartaoPainel('', cartao('Faturado', dinheiro(t.faturado), `${t.guias} guia${t.guias === 1 ? '' : 's'}`, 'faturado'), 'Ver todas as guias em Faturas')}
        ${cartaoPainel('pago', cartao('Recebido', dinheiro(t.recebido), t.faturado ? `${pct(t.recebido / t.faturado * 100)} do faturado` : '', 'recebido'), 'Ver as guias recebidas em Faturas')}
        ${cartaoPainel('glosado', cartao('Glosado', dinheiro(t.glosado), '', 'glosado'), 'Ver as guias glosadas em Faturas')}
        ${cartaoPainel('aguardando', cartao('A receber', dinheiro(t.a_receber), 'faturado e ainda não pago', 'areceber'), 'Ver as guias a receber em Faturas')}
        ${cartaoPainel('glosado', cartao('% de glosa', pct(t.pct_glosa), 'glosado ÷ faturado', 'pctglosa'), 'Ver as guias glosadas em Faturas')}
      </div>
      ${!P.convenio ? secaoConvenios : ''}
      ${false /* Gustavo 11/12 tarde: 'Por convênio e procedimento' sai do Painel da Clinicar (fica só no Resumo) */ && OPC().painelProcedimentos && P.porProc ? `
      <section class="painel">
        <div class="bloco-titulo"><h3>Por convênio e procedimento · ${h(compNome(P.comp))}</h3></div>
        ${tabelaProcedimentos(P.porProc.linhas.filter(l => (!P.convenio || l.convenio === P.convenio) && (!P.comp || l.competencia === P.comp)), P.porProc.ordem)}
      </section>` : ''}
      <section class="painel bloco-grafico">
        <div class="bloco-titulo">
          <h3>Mês a mês${P.convenio ? ` · ${h(P.convenio)}` : ''}</h3>
          <ul class="legenda" aria-label="Legenda">
            <li><i class="sw recebido"></i>Recebido</li>
            <li><i class="sw areceber"></i>A receber</li>
            <li><i class="sw glosado"></i>Glosado</li>
          </ul>
        </div>
        <div id="grafico" class="grafico"></div>
        <p class="nota-grafico">Toque numa barra para ver a competência.</p>
      </section>
      ${MOSTRAR_PROXIMOS ? `<section class="painel" id="proximos">${proximosPagamentos()}</section>` : ''}
      ${P.convenio ? secaoConvenios : ''}`;
    ligarFiltros(telaPainel);
    const todos = $('#proximos-todos');
    if (todos) todos.onclick = () => { P.proximosTodos = true; $('#proximos').innerHTML = proximosPagamentos(); };
    desenharGrafico($('#grafico'), doConv);
    // Cartões do Painel (Willian 15/12, todos os prestadores): cartão abre Faturas já filtrada pela situação
    $$('[data-painel-sit]', caixa).forEach(c => {
      const ir = () => { P.filtroSit = c.dataset.painelSit; P.busca = ''; if (P.comp === null) P.comp = competencias()[0] || ''; CF().irParaAba('faturas'); };
      c.onclick = ir;
      c.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); ir(); } };
    });
    $$('[data-ver-faturas]', caixa).forEach(b => b.onclick = () => {
      P.convenio = b.dataset.verFaturas;
      if (!P.comp) P.comp = competencias()[0];
      CF().irParaAba('faturas');
    });
  }

  // Willian 23/11: a lista "Próximos pagamentos" fica escondida por enquanto (a previsão segue em Faturas e Protocolos)
  const MOSTRAR_PROXIMOS = false;

  // "Próximos pagamentos previstos": lotes com valor a receber (só situação
  // aguardando — o que já foi pago não entra), pela previsão de pagamento.
  function proximosPagamentos(){
    const lista = (P.proximos || []).filter(x => (!P.convenio || x.convenio === P.convenio) && (!P.comp || x.competencia === P.comp));
    const total = lista.reduce((s, x) => s + x.a_receber, 0);
    const LIMITE = 8;
    const mostrar = P.proximosTodos ? lista : lista.slice(0, LIMITE);
    const titulo = `<div class="bloco-titulo"><h3>Próximos pagamentos previstos</h3><span class="quando">${lista.length} lote${lista.length === 1 ? '' : 's'} · ${dinheiro(total)} a receber</span></div>`;
    if (!lista.length) return titulo + `<p class="vazio-curto">Nada a receber${P.comp ? ` em ${h(compNome(P.comp))}` : ''}.</p>`;
    return titulo + `
      <div class="rolagem">
      <table class="tabela-valores tabela-proximos cartoes-mobile">
        <thead><tr><th>Previsão</th><th>Convênio</th><th>Lote / protocolo</th><th>Competência</th><th>Guias</th><th>A receber</th></tr></thead>
        <tbody>${mostrar.map(x => {
          const atrasado = x.previsao && P.hoje && x.previsao < P.hoje;
          return `<tr class="${atrasado ? 'atrasado' : ''}">
            <th scope="row" data-r="">${x.previsao ? `${dataBR(x.previsao)}${atrasado ? ' <span class="sit glosado">atrasado</span>' : ''}` : '<span class="quando">sem previsão</span>'}</th>
            <td data-r="Convênio">${h(x.convenio)}</td>
            <td data-r="Lote / protocolo" class="mono">${h(x.lote || '—')}</td>
            <td data-r="Competência">${compBR(x.competencia)}</td>
            <td data-r="Guias">${x.guias}</td>
            <td data-r="A receber">${dinheiro(x.a_receber)}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>
      </div>
      ${lista.length > mostrar.length ? `<button type="button" class="link" id="proximos-todos">Mostrar todos (${lista.length})</button>` : ''}`;
  }

  function cartaoPainel(sit, html, dica){
    // Willian 15/12: vale para todos os prestadores (começou na CLAUDIA LEMOS)
    return html.replace('<div class="cartao ', `<div role="button" tabindex="0" data-painel-sit="${h(sit)}" title="${h(dica)}" class="cartao clicavel `);
  }
  function cartao(rotulo, valor, sub, classe){
    return `<div class="cartao ${classe}"><span class="rotulo">${h(rotulo)}</span><strong class="valor">${valor}</strong>${sub ? `<small>${h(sub)}</small>` : ''}</div>`;
  }

  // Opção painelProcedimentos (Gustavo 11/12/2026, CLINICAR): por convênio, cada tipo de procedimento (PFR, PLESTIS,
  // PSG, CPAP, Outros com os códigos) com a quantidade de atendimentos (paciente + data) e o valor faturado; total do
  // convênio e total geral do mês.
  function tabelaProcedimentos(linhas, ordem){
    // Gustavo 11/12: cada tipo tem um valor certo por convênio (Valor unitário = Valor ÷ Atendimentos). Atendimento com
    // total diferente fica numa linha à parte ("PFR – valor diferente"), com a lista para a equipe conferir.
    const por = {};
    linhas.forEach(l => { (por[l.convenio] = por[l.convenio] || []).push(l); });
    const nomes = Object.keys(por).sort();
    if (!nomes.length) return `<div class="vazio"><strong>Nada nesta competência</strong>Escolha outra competência acima.</div>`;
    const oi = t => { const i = ordem.indexOf(t); return i < 0 ? ordem.length : i; };
    const lista = itens => `<details class="proc-lista"><summary>ver ${itens.length === 1 ? 'o atendimento' : `os ${itens.length} atendimentos`}</summary><ul>${itens.map(a =>
      `<li><b>${h(a.paciente || '—')}</b> · ${a.data ? dataBR(a.data) : 'sem data'} · ${h((a.codigos || []).join(', '))} · ${dinheiro(a.valor)}</li>`).join('')}</ul></details>`;
    let tq = 0, tv = 0;
    const corpo = nomes.map(n => {
      const ls = por[n].slice().sort((a, b) => oi(a.tipo) - oi(b.tipo) || (a.diferente ? 1 : 0) - (b.diferente ? 1 : 0) || (a.unitario || 0) - (b.unitario || 0));
      let q = 0, v = 0;
      const trs = ls.map((x, i) => { q += x.qtd; v += x.valor;
        const nome = x.tipo === 'OUTROS' ? `Outros${x.codigos && x.codigos.length ? ` <small class="quando">(${h(x.codigos.join(', '))})</small>` : ''}`
          : x.diferente ? `${h(nomeProc(x.tipo))} – valor diferente <span class="sit analise">Conferir</span>` : h(x.variante ? `${nomeProc(x.tipo)} – ${x.variante}` : nomeProc(x.tipo));
        const unit = x.tipo === 'OUTROS' || x.diferente ? '—' : dinheiro(x.unitario);
        return `
        <tr class="${i === 0 ? 'proc-ini' : ''}${x.diferente ? ' proc-dif' : ''}">
          <th scope="row" data-r="">${i === 0 ? `<button type="button" class="link" data-ver-faturas="${h(n)}" title="Ver as faturas">${h(n)}</button>` : ''}</th>
          <td data-r="Procedimento">${nome}${x.itens ? lista(x.itens) : ''}</td>
          <td data-r="Atendimentos">${x.qtd}</td>
          <td data-r="Valor">${dinheiro(x.valor)}</td>
          <td data-r="Valor unitário">${unit}${x.diferente ? `<small class="quando bloco">certo: ${dinheiro(x.unitario)}</small>` : ''}</td>
        </tr>`; }).join('');
      tq += q; tv += v;
      return trs + `
        <tr class="proc-sub"><th scope="row" data-r="">Total ${h(n)}</th><td></td><td data-r="Atendimentos">${q}</td><td data-r="Valor">${dinheiro(v)}</td><td></td></tr>`;
    }).join('');
    return `
      <div class="rolagem">
      <table class="tabela-valores tabela-procedimentos cartoes-mobile">
        <thead><tr><th>Convênio</th><th>Procedimento</th><th>Atendimentos</th><th>Valor</th><th>Valor unitário</th></tr></thead>
        <tbody>${corpo}</tbody>
        <tfoot><tr class="total"><th scope="row" data-r="">Total do mês</th><td></td><td data-r="Atendimentos">${tq}</td><td data-r="Valor">${dinheiro(tv)}</td><td></td></tr></tfoot>
      </table>
      </div>`;
  }

  function tabelaConvenios(linhas){
    const por = {};
    linhas.forEach(l => { (por[l.convenio] = por[l.convenio] || []).push(l); });
    const nomes = Object.keys(por).sort();
    if (!nomes.length) return `<div class="vazio"><strong>Nada nesta competência</strong>Escolha outra competência acima.</div>`;
    const total = somar(linhas);
    // painelTipos (Gustavo 10/12/2026): coluna com o tipo de guia mostrado no Painel, logo depois de Guias.
    const TIPO_PAINEL = { 'HONORÁRIO': 'Honorário' };
    const tipoCol = OPC().painelTipos ? OPC().painelTipos.map(t => TIPO_PAINEL[t] || tipoNome(t)).join(', ') : null;
    const linha = (nome, t, ehTotal) => `
      <tr class="${ehTotal ? 'total' : ''}">
        <th scope="row" data-r="">${ehTotal ? 'Total' : `<button type="button" class="link" data-ver-faturas="${h(nome)}" title="Ver as faturas">${h(nome)}</button>`}</th>
        <td data-r="Guias">${t.guias}</td>${tipoCol ? `
        <td data-r="Tipo de guia">${h(tipoCol)}</td>` : ''}
        <td data-r="Faturado">${dinheiro(t.faturado)}</td>
        <td data-r="Recebido">${dinheiro(t.recebido)}</td>
        <td data-r="Glosado">${dinheiro(t.glosado)}</td>
        <td data-r="A receber">${dinheiro(t.a_receber)}</td>
        <td data-r="% glosa">${pct(t.pct_glosa)}</td>
      </tr>`;
    return `
      <div class="rolagem">
      <table class="tabela-valores cartoes-mobile">
        <thead><tr><th>Convênio</th><th>Guias</th>${tipoCol ? '<th>Tipo de guia</th>' : ''}<th>Faturado</th><th>Recebido</th><th>Glosado</th><th>A receber</th><th>% glosa</th></tr></thead>
        <tbody>${nomes.map(n => linha(n, somar(por[n]))).join('')}</tbody>
        ${nomes.length > 1 ? `<tfoot>${linha('', total, true)}</tfoot>` : ''}
      </table>
      </div>`;
  }

  // Barras empilhadas por competência: recebido + a receber + glosado.
  // SVG puro; redesenha quando a largura muda (celular girando, etc.).
  let observador = null;
  function desenharGrafico(alvo, linhas){
    if (observador){ observador.disconnect(); observador = null; }
    const comps = Array.from(new Set(linhas.map(l => l.competencia))).sort().slice(-12);
    const dados = comps.map(c => ({ comp: c, ...somar(linhas.filter(l => l.competencia === c)) }));
    if (!dados.length){ alvo.innerHTML = '<div class="vazio">Sem dados.</div>'; return; }

    const desenhar = () => {
      const largura = Math.max(280, alvo.clientWidth || 600);
      const estreito = largura < 520;
      const altura = estreito ? 220 : 260;
      const m = { t: 14, r: 8, b: 34, l: estreito ? 46 : 64 };
      const w = largura - m.l - m.r, hgt = altura - m.t - m.b;
      const max = Math.max(1, ...dados.map(d => d.recebido + d.a_receber + d.glosado));
      const passo = escalaPasso(max);
      const topo = Math.ceil(max / passo) * passo;
      const y = v => m.t + hgt - (v / topo) * hgt;
      const banda = w / dados.length;
      const bw = Math.max(8, Math.min(44, banda * 0.62));
      const grades = [];
      for (let v = 0; v <= topo + 0.001; v += passo) grades.push(v);
      const segs = ['recebido', 'a_receber', 'glosado'];
      const classe = { recebido: 'recebido', a_receber: 'areceber', glosado: 'glosado' };
      const nomes = { recebido: 'Recebido', a_receber: 'A receber', glosado: 'Glosado' };
      const barras = dados.map((d, i) => {
        const x = m.l + banda * i + (banda - bw) / 2;
        let base = 0, segsHtml = '';
        const ativo = !P.comp || P.comp === d.comp;
        const partes = segs.filter(s => d[s] > 0);
        partes.forEach((s, k) => {
          const y0 = y(base), y1 = y(base + d[s]);
          const alt = Math.max(0, y0 - y1 - (k > 0 ? 2 : 0)); // 2px de respiro entre segmentos
          segsHtml += k === partes.length - 1
            ? `<path class="seg ${classe[s]}" d="${caminhoTopoArredondado(x, y1, bw, alt, 4)}"/>`
            : `<rect class="seg ${classe[s]}" x="${x}" y="${y1}" width="${bw}" height="${alt}"/>`;
          base += d[s];
        });
        const rotuloMes = CF().MESES_CURTO[Number(d.comp.slice(5, 7)) - 1];
        const mostrarAno = d.comp.slice(5, 7) === '01' || (i === 0 && !(dados[1] && dados[1].comp.slice(5, 7) === '01'));
        return `<g class="barra ${ativo ? '' : 'apagada'}" data-comp="${d.comp}" tabindex="0" role="button" aria-label="${h(compBR(d.comp))}: faturado ${h(dinheiro(d.faturado))}">
          <rect class="alvo" x="${m.l + banda * i}" y="${m.t}" width="${banda}" height="${altura - m.t}"/>
          ${segsHtml}
          <text class="eixo-x" x="${x + bw / 2}" y="${altura - 18}" text-anchor="middle">${estreito ? rotuloMes.slice(0, 1) + rotuloMes.slice(1).toLowerCase() : rotuloMes}</text>
          ${mostrarAno ? `<text class="eixo-x ano" x="${x + bw / 2}" y="${altura - 4}" text-anchor="middle">${d.comp.slice(0, 4)}</text>` : ''}
        </g>`;
      }).join('');
      const svg = `
        <svg viewBox="0 0 ${largura} ${altura}" width="${largura}" height="${altura}" role="img" aria-label="Faturamento por competência">
          ${grades.map(v => `<line class="grade" x1="${m.l}" x2="${largura - m.r}" y1="${y(v)}" y2="${y(v)}"/>
            <text class="eixo-y" x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${v === 0 ? '0' : h(dinheiroCurto(v).replace('R$ ', ''))}</text>`).join('')}
          ${barras}
        </svg>
        <div class="dica-grafico" hidden></div>`;
      alvo.innerHTML = svg;
      const dica = $('.dica-grafico', alvo);
      const mostrar = (g, ev) => {
        const d = dados.find(x => x.comp === g.dataset.comp);
        dica.innerHTML = `<strong>${compNome(d.comp)}</strong>
          <span><b>Faturado</b> ${dinheiro(d.faturado)}</span>
          ${segs.map(s => `<span><i class="sw ${classe[s]}"></i>${nomes[s]} ${dinheiro(d[s])}</span>`).join('')}`;
        dica.hidden = false;
        const caixa = alvo.getBoundingClientRect();
        const r = g.getBoundingClientRect();
        let left = r.left - caixa.left + r.width / 2 - dica.offsetWidth / 2;
        left = Math.max(0, Math.min(left, caixa.width - dica.offsetWidth));
        dica.style.left = `${left}px`;
        dica.style.top = `0px`;
      };
      $$('.barra', alvo).forEach(g => {
        g.addEventListener('mouseenter', ev => mostrar(g, ev));
        g.addEventListener('focus', ev => mostrar(g, ev));
        g.addEventListener('mouseleave', () => { dica.hidden = true; });
        g.addEventListener('blur', () => { dica.hidden = true; });
        const escolher = () => { P.comp = P.comp === g.dataset.comp ? '' : g.dataset.comp; telaPainel(); };
        g.addEventListener('click', escolher);
        g.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); escolher(); } });
      });
    };

    desenhar();
    let ultimaLargura = alvo.clientWidth;
    if (window.ResizeObserver){
      observador = new ResizeObserver(() => {
        if (!document.body.contains(alvo)){ observador.disconnect(); return; }
        if (Math.abs(alvo.clientWidth - ultimaLargura) > 4){ ultimaLargura = alvo.clientWidth; desenhar(); }
      });
      observador.observe(alvo);
    }
  }

  function escalaPasso(max){
    const bruto = max / 4;
    const p10 = Math.pow(10, Math.floor(Math.log10(bruto)));
    const n = bruto / p10;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p10;
  }

  // Retângulo com os cantos de cima arredondados (base reta no eixo).
  function caminhoTopoArredondado(x, y, w, altura, r){
    r = Math.min(r, w / 2, altura);
    return `M${x},${y + altura} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + altura} Z`;
  }

  // ---------------------------------------------------------------- faturas
  async function telaFaturas(){
    const caixa = $('#portal');
    if (P.comp === null) P.comp = competencias()[0] || '';
    if (!competencias().length){
      caixa.innerHTML = cabecalho('Faturas', '') + `<div class="painel vazio"><strong>Ainda não há faturas</strong>Elas aparecem depois da sincronização das planilhas.</div>`;
      return;
    }
    caixa.innerHTML = `
      ${cabecalho('Faturas', OPC().faturasPorConvenio ? 'Atendimentos da competência por convênio, com a situação de cada procedimento. Clique no convênio para abrir.' : 'Lotes e guias da competência, com a situação de cada procedimento.', filtros({ todas: true }))}
      ${OPC().cartoesTipo ? `<div class="cartoes lotes-cartoes tipo-cartoes" id="fat-tipos"></div>` : ''}
      ${''/* Gustavo 11/12 tarde: tirar os cartões de convênio/procedimento da Clinicar em Faturas (ficou muita coisa) */}
      <div class="pasta faturas-pasta">
        <div class="pasta-barra">
          <div class="pasta-resumo" id="fat-resumo"></div>
          <div class="pasta-filtros">
            <div class="segmento rolavel" role="group" aria-label="Situação">
              ${(OPC().filtroRecursadas
                ? [['', 'Todas'], ['pago', 'Pagas'], ['glosado', 'Glosadas'], ['recursado', 'Recursadas'], ['aguardando', 'Aguardando']]
                : OPC().statusPlanilha
                ? [['', 'Todas'], ['pago', 'Pagas'], ['aguardando', 'Aguardando'], ['recursado', 'Recursadas'], ['acatada', 'Acatadas'], ['analise', 'Em análise'], ['glosado', 'Glosadas']]
                : [['', 'Todas'], ['pago', 'Pagas'], ['parcial', 'Parciais'], ['glosado', 'Glosadas'], ...(OPC().filtroAcatadas ? [['acatada', 'Acatadas']] : []), ...(OPC().atencaoEmAnalise ? [['analise', 'Em análise p/ recurso']] : []), ['aguardando', 'Aguardando']]).map(([v, n]) =>
                `<button type="button" data-sit="${v}" aria-pressed="${P.filtroSit === v}">${n}</button>`).join('')}
            </div>
            <input type="search" id="fat-busca" placeholder="Buscar paciente ou guia" value="${h(P.busca)}" aria-label="Buscar paciente ou guia">
          </div>
        </div>
        <div id="fat-lista"><div class="carregando">Carregando…</div></div>
      </div>`;
    ligarFiltros(telaFaturas);
    $('.segmento', caixa).onclick = ev => {
      const b = ev.target.closest('[data-sit]');
      if (!b) return;
      P.filtroSit = b.dataset.sit;
      $$('.segmento button', caixa).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      listaFaturas();
    };
    $('#fat-busca').oninput = ev => { P.busca = ev.target.value; listaFaturas(); };
    // "Todas": carrega competência por competência (cada uma fica no cache).
    const chave = P.comp;
    const faltam = (chave ? [chave] : competencias()).filter(c => !P.faturas[c]);
    try {
      let feitas = 0;
      await Promise.all(faltam.map(async c => {
        const resp = await CF().api(`/api/prestador?acao=faturas&mes=${c}${qMedico()}`);
        P.faturas[c] = resp.linhas;
        (P.procRes = P.procRes || {})[c] = resp.por_procedimento ? resp.por_procedimento.linhas : null;   // CLINICAR: resumo do servidor
        feitas++;
        const alvo = $('#fat-lista');
        if (alvo && faltam.length > 1 && feitas < faltam.length) alvo.innerHTML = `<div class="carregando">Carregando ${feitas} de ${faltam.length} competências…</div>`;
      }));
    } catch (e){ $('#fat-lista').innerHTML = `<div class="vazio"><strong>Não deu para carregar</strong>${h(e.message)}</div>`; return; }
    if (P.comp === chave) listaFaturas();
  }

  function listaFaturas(){
    const fonte = P.comp ? (P.faturas[P.comp] || []) : competencias().flatMap(c => (P.faturas[c] || []).map(l => ({ ...l, competencia: c })));
    const doConv = fonte.filter(l => !P.convenio || l.convenio === P.convenio);
    // cartoesTipo (Gustavo 10/12): cartões Consulta / SADT / Honorário filtram a lista; clicar de novo (ou em Todos) limpa.
    const tiposCx = $('#fat-tipos');
    if (tiposCx){
      const tot = ls => ({ ...somarTipo(ls.map(linhaTipo)), guias: new Set(ls.map(l => `${l.convenio}|${l.guia}`)).size });
      tiposCx.innerHTML = cartaoTipo('', 'Todos os tipos', tot(doConv), !P.tipo, 'Ver todos os tipos')
        + TIPOS_CARTAO.map(([k, nome]) => cartaoTipo(k, nome, tot(doConv.filter(l => l.tipo === k)), P.tipo === k, P.tipo === k ? 'Clique de novo para ver todos' : `Ver só ${nome}`)).join('');
      ligarCartoesTipo(tiposCx, k => { P.tipo = k && P.tipo !== k ? k : ''; listaFaturas(); });
    }
    let todas = OPC().cartoesTipo && P.tipo ? doConv.filter(l => l.tipo === P.tipo) : doConv;
    // CLINICAR (painelProcedimentos, Gustavo 11/12): cartões de convênio (menores) e de procedimento (maiores).
    const procCx = $('#fat-proc');
    if (procCx) todas = cartoesProcedimento(procCx, doConv, (P.comp ? [P.comp] : competencias()).flatMap(c => (P.procRes || {})[c] || []));
    const b = P.busca.trim().toUpperCase();
    // filtroRecursadas (CLAUDIA LEMOS, Gustavo 11/12): "Recursadas" junta o recursado, o recurso recebido e o recurso negado
    const chaveFiltro0 = l => (OPC().statusPlanilha && statusDaLinha(l)) || (OPC().filtroAcatadas && sitLinha(l));   // statusPlanilha: filtra pelo STATUS
    const chaveFiltro = l => { const k = chaveFiltro0(l); if (!OPC().filtroRecursadas) return k;
      // Gustavo 11/12: Glosadas = glosa ainda SEM recurso (glosado, parcial, em análise); com recurso feito vai para Recursadas
      return ['rec_recebido', 'rec_negado'].includes(k) ? 'recursado' : ['parcial', 'analise'].includes(k) ? 'glosado' : k; };
    const lista = todas.filter(l => (!P.filtroSit || (chaveFiltro(l) ? chaveFiltro(l) === P.filtroSit : (l.situacao === P.filtroSit || sitLinha(l) === P.filtroSit)))
      && (!b || String(l.paciente || '').toUpperCase().includes(b) || String(l.guia || '').includes(b)));
    const t = somar(todas.map(l => ({ faturado: l.faturado, recebido: l.recebido, glosado: Math.max(0, l.glosado || 0), a_receber: l.situacao === 'aguardando' ? l.faturado : 0 })));
    const guias = new Set(todas.map(l => `${l.convenio}|${l.guia}`)).size;
    $('#fat-resumo').innerHTML = `<strong>${h(compNome(P.comp))}</strong>${OPC().cartoesTipo && P.tipo ? ` · ${h(tipoNome(P.tipo))}` : ''}${P.procConv ? ` · ${h(CONVENIO_NOME[P.procConv] || P.procConv)}` : ''}${P.procTipo ? ` · ${h((([t, v, d]) => t === 'OUTROS' ? 'Outros' : `${nomeProc(t)}${v ? ' – ' + v : ''}${d ? ' – valor diferente' : ''}`)(P.procTipo.split('|')))}` : ''} · ${guias} guia${guias === 1 ? '' : 's'} · faturado ${dinheiro(t.faturado)} · recebido ${dinheiro(t.recebido)}`;
    const alvo = $('#fat-lista');
    if (!lista.length){
      alvo.innerHTML = `<div class="vazio"><strong>${todas.length ? 'Nada com esse filtro' : 'Nada nesta competência'}</strong>${todas.length ? 'Mude a situação ou limpe a busca.' : 'Escolha outra competência ou convênio.'}</div>`;
      return;
    }
    // Agrupa por convênio + lote. Com faturasPorConvenio (Gustavo 03/12: Marcelo Raposo e Nilton) o bloco é o
    // convênio inteiro do mês, sem lote: Unimed Macaé primeiro, depois Unimed Intercâmbio; dentro, consulta, SADT, honorário.
    const porConv = !!OPC().faturasPorConvenio;
    const grupos = [];
    const idx = {};
    lista.forEach(l => {
      // lotesTabela (Gustavo 09/12): linha sem nº de lote (ex.: Petrobras da Oxigênio) separa pela data do lote.
      const k = `${l.competencia || P.comp}|${l.convenio}|${porConv ? '' : (l.lote || (OPC().lotesTabela ? `@${l.data_lote || ''}` : ''))}`;
      if (!idx[k]){ idx[k] = { competencia: l.competencia || P.comp, convenio: l.convenio, lote: porConv ? null : l.lote, data_lote: porConv ? null : l.data_lote, semLote: porConv, linhas: [] }; grupos.push(idx[k]); }
      idx[k].linhas.push(l);
    });
    if (porConv){
      const oc = c => { const i = ORDEM_CONVENIO.findIndex(x => String(c || '').includes(x)); return i < 0 ? ORDEM_CONVENIO.length : i; };
      const ot = t => { const i = ORDEM_TIPO.indexOf(t); return i < 0 ? ORDEM_TIPO.length : i; };
      grupos.sort((a, b) => b.competencia.localeCompare(a.competencia) || oc(a.convenio) - oc(b.convenio) || a.convenio.localeCompare(b.convenio));
      grupos.forEach(g => g.linhas.sort((x, y) => ot(x.tipo) - ot(y.tipo)
        || String(x.paciente || '').localeCompare(String(y.paciente || ''), 'pt-BR')
        || String(x.data || '').localeCompare(String(y.data || '')) || String(x.guia || '').localeCompare(String(y.guia || ''), 'pt-BR', { numeric: true })));
    }
    else if (!P.comp) grupos.sort((a, b) => b.competencia.localeCompare(a.competencia));
    // Gustavo 26/11: cada lote aparece FECHADO (faturado, pago e aguardando do lote) e abre ao clicar.
    // Com busca de paciente/guia os lotes abrem sozinhos (para ver a guia achada).
    const abrirTodos = !!b;
    const dicaAbrir = porConv ? 'Abrir e ver os atendimentos' : 'Abrir o lote e ver as guias', dicaFechar = porConv ? 'Fechar' : 'Fechar o lote';
    if (OPC().lotesTabela && !porConv) return tabelaDeLotes(grupos, alvo, abrirTodos);
    if (!OPC().lotesFechados && !porConv){ alvo.onclick = null; alvo.innerHTML = grupos.map(loteAberto).join(''); return; }
    alvo.innerHTML = grupos.map(g => {
      const chaveLote = `${g.competencia}|${g.convenio}|${g.lote || ''}`;
      const aberto = abrirTodos || (OPC().faturasAbertas ? !P.fechados.has(chaveLote) : P.abertos.has(chaveLote));
      const tg = somar(g.linhas.map(l => ({ faturado: l.faturado, recebido: l.recebido, glosado: Math.max(0, l.glosado || 0), a_receber: l.situacao === 'aguardando' ? l.faturado : 0 })));
      const nGuias = new Set(g.linhas.map(l => l.guia)).size;
      const sitLote = situacaoLote(g.linhas);
      return `
        <section class="lote${aberto ? ' aberto' : ''}" data-lote="${h(chaveLote)}">
          <button type="button" class="lote-cabeca" aria-expanded="${aberto}" title="${aberto ? dicaFechar : dicaAbrir}">
            <span class="lote-id">
              <span class="seta" aria-hidden="true"></span>
              ${P.comp ? '' : `<span class="chip comp">${compBR(g.competencia)}</span>`}
              ${g.semLote ? `<strong>${h(CONVENIO_NOME[g.convenio] || g.convenio)}</strong>` : `<span class="chip conv">${h(g.convenio)}</span>
              <strong>Lote ${h(g.lote || 'sem número')}</strong>`}
              ${g.data_lote ? `<span class="quando">${dataBR(g.data_lote)}</span>` : ''}
            </span>
            <span class="lote-tot">
              <span>${nGuias} guia${nGuias === 1 ? '' : 's'}</span>
              <span>Faturado <b>${dinheiro(tg.faturado)}</b></span>
              <span>Pago <b>${dinheiro(tg.recebido)}</b></span>
              ${tg.glosado >= 0.005 ? `<span>Glosado <b>${dinheiro(tg.glosado)}</b></span>` : ''}
              <span>Aguardando pagamento <b>${dinheiro(tg.a_receber)}</b></span>
              <span class="previsao">${situacaoHtml(g.convenio, situacaoLinhas(g.linhas))}</span>
              ${selo(sitLote)}
            </span>
          </button>
          ${aberto ? tabelaLote(g) : ''}
        </section>`;
    }).join('');
    alvo.onclick = ev => {
      const cab = ev.target.closest('.lote-cabeca');
      if (!cab) return;
      const sec = cab.closest('.lote'), k = sec.dataset.lote;
      const g = grupos.find(x => `${x.competencia}|${x.convenio}|${x.lote || ''}` === k);
      const abrir = !sec.classList.contains('aberto');
      if (abrir){ P.abertos.add(k); P.fechados.delete(k); sec.insertAdjacentHTML('beforeend', tabelaLote(g)); }
      else { P.abertos.delete(k); P.fechados.add(k); const t = $('.rolagem', sec); if (t) t.remove(); }
      sec.classList.toggle('aberto', abrir);
      cab.setAttribute('aria-expanded', String(abrir));
      cab.title = abrir ? dicaFechar : dicaAbrir;
    };
  }

  // Cartões da CLINICAR em Faturas (Gustavo 11/12/2026): em cima, um cartão menor por convênio (Unimed por operadora) +
  // Todos; embaixo, um cartão maior por procedimento (PFR, PLESTIS, PSG, CPAP, Outros e os "valor diferente"), com
  // atendimentos, valor e valor unitário — mesma regra por atendimento (convênio + paciente + data) do Painel (o servidor
  // marca cada linha: proc_at, proc_conv, proc_tipo, proc_unit, proc_dif). Clicar no convênio filtra os procedimentos e a
  // lista; clicar no procedimento filtra a lista; clicar de novo ou em Todos limpa. Devolve as linhas filtradas.
  const ORDEM_PROC = ['PFR', 'PFR COM VOLUMES', 'PICO DE FLUXO', 'PLESTIS', 'PLETISMOGRAFIA', 'PSG', 'CPAP', 'OUTROS'];
  // nome do tipo na tela (Gustavo 11/12)
  const NOME_PROC = { 'PLETISMOGRAFIA': 'Pletismografia por lateralidade (41501195)', 'PICO DE FLUXO': 'Pico de fluxo (40105067 + 41401514)', 'PFR COM VOLUMES': 'PFR com volumes (40105032)' };
  const nomeProc = t => NOME_PROC[t] || t;
  // resumo = linhas do servidor (mesmas do Painel: { convenio, tipo, variante, diferente, qtd, valor, unitario }); as linhas da
  // lista trazem proc_conv e proc_chaves ("tipo|variante|dif"). Números dos cartões = resumo, para bater com o Painel.
  function cartoesProcedimento(caixa, linhas, resumo){
    const P_conv = P.convenio;   // filtro de convênio da planilha (ex.: UNIMED = Macaé + Intercâmbio)
    const base = resumo.filter(l => !P_conv || l.convenio === P_conv || l.convenio.startsWith(P_conv + ' '));
    const convs = [...new Set(base.map(l => l.convenio))].sort();
    if (P.procConv && !convs.includes(P.procConv)){ P.procConv = ''; P.procTipo = ''; }
    const doConv = P.procConv ? base.filter(l => l.convenio === P.procConv) : base;
    const chave = l => `${l.tipo}|${l.variante || ''}|${l.diferente ? 'dif' : ''}`;
    const grupos = {};
    doConv.forEach(l => { (grupos[chave(l)] = grupos[chave(l)] || []).push(l); });
    const oi = t => { const i = ORDEM_PROC.indexOf(t); return i < 0 ? ORDEM_PROC.length : i; };
    const chaves = Object.keys(grupos).sort((a, b) => {
      const ga = grupos[a][0], gb = grupos[b][0];
      return oi(ga.tipo) - oi(gb.tipo) || (ga.diferente ? 1 : 0) - (gb.diferente ? 1 : 0) || (ga.unitario || 0) - (gb.unitario || 0);
    });
    if (P.procTipo && !chaves.includes(P.procTipo)) P.procTipo = '';
    const soma = ls => ({ qtd: ls.reduce((s, l) => s + l.qtd, 0), valor: ls.reduce((s, l) => s + l.valor, 0),
      units: [...new Set(ls.map(l => l.unitario).filter(u => u !== null && u !== undefined))] });
    const clic = (attr, k, ativo, dica) => `<div role="button" tabindex="0" ${attr}="${h(k)}" title="${h(dica)}" aria-pressed="${ativo}" class="cartao clicavel ${ativo ? 'ativo ' : ''}`;
    const cConv = (k, nome, ls) => { const r = soma(ls), ativo = k ? P.procConv === k : !P.procConv;
      return cartao(nome, dinheiro(r.valor), `${r.qtd} atendimento${r.qtd === 1 ? '' : 's'}`, k ? 'tipo-guia' : 'faturado')
        .replace('<div class="cartao ', clic('data-proc-conv', k, ativo, k ? (ativo ? 'Clique de novo para ver todos' : `Ver só ${nome}`) : 'Ver todos os convênios')); };
    const cProc = k => { const ls = grupos[k], r = soma(ls), x = ls[0], ativo = P.procTipo === k;
      const nome = x.tipo === 'OUTROS' ? 'Outros' : x.diferente ? `${nomeProc(x.tipo)} – valor diferente` : x.variante ? `${nomeProc(x.tipo)} – ${x.variante}` : nomeProc(x.tipo);
      const unit = x.tipo === 'OUTROS' ? 'sem valor certo' : x.diferente ? `certo: ${r.units.length === 1 ? dinheiro(r.units[0]) : 'varia por convênio'} · conferir`
        : r.units.length === 1 ? `unitário ${dinheiro(r.units[0])}` : `unitário varia por convênio (${r.units.length})`;
      return cartao(nome, dinheiro(r.valor), `${r.qtd} atendimento${r.qtd === 1 ? '' : 's'} · ${unit}`, x.diferente ? 'proc-dif' : x.tipo === 'OUTROS' ? 'glosado' : 'recebido')
        .replace('<div class="cartao ', clic('data-proc-tipo', k, ativo, ativo ? 'Clique de novo para ver todos' : `Ver só ${nome}`)); };
    caixa.innerHTML = `
      <div class="cartoes lotes-cartoes proc-convs">
        ${cConv('', 'Todos os convênios', base)}
        ${convs.map(c => cConv(c, CONVENIO_NOME[c] || c, base.filter(l => l.convenio === c))).join('')}
      </div>
      <div class="cartoes lotes-cartoes proc-tipos">${chaves.map(cProc).join('')}</div>`;
    const ligar = (sel, ir) => $$(sel, caixa).forEach(c => {
      c.onclick = () => ir(c); c.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); ir(c); } };
    });
    ligar('[data-proc-conv]', c => { const k = c.dataset.procConv; P.procConv = k && P.procConv !== k ? k : ''; P.procTipo = ''; listaFaturas(); });
    ligar('[data-proc-tipo]', c => { const k = c.dataset.procTipo; P.procTipo = P.procTipo !== k ? k : ''; listaFaturas(); });
    if (!P.procConv && !P.procTipo) return linhas;
    const ats = new Set(linhas.filter(l => (!P.procConv || l.proc_conv === P.procConv) && (!P.procTipo || (l.proc_chaves || []).includes(P.procTipo))).map(l => l.proc_at));
    return linhas.filter(l => ats.has(l.proc_at));
  }

  // linha de Faturas no formato dos cartões por tipo (glosa negativa da Unimed não conta; acatado = STATUS ACATADO)
  const linhaTipo = l => ({ faturado: l.faturado, recebido: l.recebido, glosado: Math.max(0, l.glosado || 0),
    acatado: semAcentoSt(l.status).startsWith('ACATAD') ? Math.max(0, l.glosado || 0) : 0, a_receber: l.situacao === 'aguardando' ? l.faturado : 0, guias: 0 });

  // Opção lotesTabela (Gustavo 09/12, OXIGENIO): cada lote é UMA linha fechada de uma tabela (convênio, lote, envio,
  // competência, tipo, guias, faturado, recebido, glosado, situação); clicar abre as guias logo abaixo, clicar de novo fecha.
  function tabelaDeLotes(grupos, alvo, abrirTodos){
    const chave = g => `${g.competencia}|${g.convenio}|${g.lote || `@${g.data_lote || ''}`}`;
    grupos.sort((a, b) => b.competencia.localeCompare(a.competencia) || a.convenio.localeCompare(b.convenio)
      || String(b.data_lote || '').localeCompare(String(a.data_lote || '')) || String(a.lote || '').localeCompare(String(b.lote || ''), 'pt-BR', { numeric: true }));
    const tiposDo = g => [...new Set(g.linhas.map(l => tipoNome(l.tipo || 'OUTROS')))].join(' / ');
    const detalhe = g => `
          <tr class="lt-detalhe"><td colspan="10">
            <div class="rolagem">
            <table class="tabela-faturas lt-guias cartoes-mobile">
              <thead><tr><th>Paciente</th><th>Guia</th><th>Senha</th><th>Data</th><th>Código</th><th>Procedimento</th><th>Qtd</th><th>Faturado</th><th>Recebido</th><th>Glosado</th><th>Situação</th></tr></thead>
              <tbody>
                ${g.linhas.map(l => `
                <tr>
                  <th scope="row" class="c-pac" data-r="">${h(l.paciente || '—')}${l.medico && !P.medico ? `<small class="quando bloco">${h(l.medico)}</small>` : ''}</th>
                  <td class="mono" data-r="Guia">${h(l.guia || '—')}</td>
                  <td class="mono" data-r="Senha">${h(l.senha || '—')}</td>
                  <td class="mono" data-r="Data">${dataBR(l.data)}</td>
                  <td class="mono" data-r="Código">${h(l.codigo || '')}</td>
                  <td class="c-proc" data-r="Procedimento">${h(l.procedimento || '')}</td>
                  <td class="num" data-r="Qtd">${l.qtd === null || l.qtd === undefined ? '—' : String(l.qtd).replace('.', ',')}</td>
                  <td class="num" data-r="Faturado">${dinheiro(l.faturado)}</td>
                  <td class="num" data-r="Recebido">${l.recebido === null ? '—' : dinheiro(l.recebido)}</td>
                  <td class="num" data-r="Glosado">${l.glosado === null ? '—' : dinheiro(Math.max(0, l.glosado))}</td>
                  <td data-r="Situação">${selo(sitLinha(l))}${OPC().statusPlanilha ? '' : historicoHtml(l)}</td>
                </tr>${OPC().statusPlanilha ? linhaDetalheGuia(l, 11) : ''}`).join('')}
              </tbody>
            </table>
            </div>
          </td></tr>`;
    const linha = g => {
      const k = chave(g), aberto = abrirTodos || P.abertos.has(k);
      const t = somar(g.linhas.map(l => ({ faturado: l.faturado, recebido: l.recebido, glosado: Math.max(0, l.glosado || 0) })));
      const nGuias = new Set(g.linhas.map(l => l.guia)).size;
      return `
          <tbody class="lt-lote${aberto ? ' aberto' : ''}" data-lote="${h(k)}">
            <tr class="lt-linha" tabindex="0" role="button" aria-expanded="${aberto}" title="${aberto ? 'Fechar o lote' : 'Abrir o lote e ver as guias'}">
              <td data-r="Convênio"><span class="seta" aria-hidden="true"></span> ${h(CONVENIO_NOME[g.convenio] || g.convenio)}</td>
              <td class="mono" data-r="Lote / protocolo">${h(g.lote || 'sem número')}</td>
              <td class="mono" data-r="Envio">${g.data_lote ? dataBR(g.data_lote) : '—'}</td>
              <td class="mono" data-r="Competência">${compBR(g.competencia)}</td>
              <td data-r="Tipo">${h(tiposDo(g))}</td>
              <td class="num" data-r="Guias">${nGuias}</td>
              <td class="num" data-r="Faturado">${dinheiro(t.faturado)}</td>
              <td class="num" data-r="Recebido">${dinheiro(t.recebido)}</td>
              <td class="num" data-r="Glosado">${dinheiro(t.glosado)}</td>
              <td data-r="Situação" class="lt-sit">${OPC().statusPlanilha ? partesLoteStatus(g).map(selo).join(' ') : `${selo(situacaoLote(g.linhas))} <small class="quando">${situacaoHtml(g.convenio, situacaoLinhas(g.linhas))}</small>`}</td>
            </tr>
            ${aberto ? detalhe(g) : ''}
          </tbody>`;
    };
    alvo.innerHTML = `
      <div class="rolagem">
      <table class="tabela-faturas tabela-lotes cartoes-mobile">
        <thead><tr><th>Convênio</th><th>Lote / protocolo</th><th>Envio</th><th>Competência</th><th>Tipo</th><th>Guias</th><th>Faturado</th><th>Recebido</th><th>Glosado</th><th>Situação</th></tr></thead>
        ${grupos.map(linha).join('')}
      </table>
      </div>`;
    const alternar = tr => {
      const corpo = tr.closest('.lt-lote'), k = corpo.dataset.lote;
      const g = grupos.find(x => chave(x) === k);
      const abrir = !corpo.classList.contains('aberto');
      if (abrir){ P.abertos.add(k); tr.insertAdjacentHTML('afterend', detalhe(g)); }
      else { P.abertos.delete(k); const d = $('.lt-detalhe', corpo); if (d) d.remove(); }
      corpo.classList.toggle('aberto', abrir);
      tr.setAttribute('aria-expanded', String(abrir));
      tr.title = abrir ? 'Fechar o lote' : 'Abrir o lote e ver as guias';
    };
    alvo.onclick = ev => { const tr = ev.target.closest('.lt-linha'); if (tr) alternar(tr); };
    alvo.onkeydown = ev => { const tr = ev.target.closest('.lt-linha'); if (tr && (ev.key === 'Enter' || ev.key === ' ')){ ev.preventDefault(); alternar(tr); } };
  }

  // statusPlanilha (Gustavo 09/12): situação do lote = composição dos STATUS das guias, nesta ordem:
  // "Pago em dd/mm/aaaa" · Aguardando (previsão ou chamado) · Aguardando repasse · Recursado R$ X em dd/mm/aaaa ·
  // Glosa em análise R$ X · Acatado R$ X · Recurso recebido R$ X · Recurso negado R$ X · Parcial · Glosado R$ X.
  function partesLoteStatus(g){
    const por = {};
    g.linhas.forEach(l => { const k = statusDaLinha(l) || l.situacao; (por[k] = por[k] || []).push(l); });
    const misto = Object.keys(por).length > 1;
    const soma = (ls, c) => ls.reduce((s, l) => s + Math.max(Number(l[c]) || 0, 0), 0);
    const datas = (ls, c) => ls.map(l => l[c]).filter(Boolean).sort();
    const quando = ds => !ds.length ? '' : ds[0] === ds[ds.length - 1] ? ` em ${dataBR(ds[0])}` : ` em ${ddmm(ds[0])} a ${dataBR(ds[ds.length - 1])}`;
    const val = v => v >= 0.005 ? ` ${dinheiro(v)}` : '';
    const out = [];
    if (por.pago) out.push({ nome: `Pago${quando(datas(por.pago, 'data_pagamento'))}`, classe: 'pago' });
    if (por.aguardando){
      const lc = por.aguardando.find(l => chamadoDaLinha({ ...l, situacao: 'aguardando' }));
      if (lc){
        const c = lc.chamado;
        out.push({ nome: `${rotuloChamado(c)} nº ${c.numero}${c.aberto_em ? ` · ${dataBR(c.aberto_em)}` : ''}${prazoResposta(c) ? ` · previsão de resposta ${prazoResposta(c)}` : ''}`, classe: 'chamado' });
      } else {
        const prev = datas(por.aguardando, 'previsao').pop();
        out.push({ nome: `Aguardando pagamento${misto ? val(soma(por.aguardando, 'faturado')) : ''}${prev ? ` ${/^BRADESCO/i.test(g.convenio || '') ? 'até' : 'dia'} ${dataBR(prev)}` : ''}`, classe: 'aguardando' });
      }
    }
    if (por.repasse) out.push({ nome: `Aguardando repasse${misto ? val(soma(por.repasse, 'faturado')) : ''}`, classe: 'aguardando' });
    if (por.recursado){
      const d = datas(por.recursado, 'recurso_data').pop();
      out.push({ nome: `Recursado${val(soma(por.recursado, 'glosado'))}${d ? ` em ${dataBR(d)}` : ''}`, classe: 'recursado' });
    }
    if (por.analise) out.push({ nome: `Glosa em análise${val(soma(por.analise, 'glosado'))}`, classe: 'analise' });
    if (por.acatada) out.push({ nome: `Acatado${val(soma(por.acatada, 'glosado'))}`, classe: 'acatada' });
    if (por.rec_recebido) out.push({ nome: `Recurso recebido${val(soma(por.rec_recebido, 'recebido'))}`, classe: 'pago' });
    if (por.rec_negado) out.push({ nome: `Recurso negado${val(soma(por.rec_negado, 'glosado'))}`, classe: 'glosado' });
    if (por.parcial) out.push({ nome: `Parcial${val(soma(por.parcial, 'glosado'))}`, classe: 'parcial' });
    if (por.glosado) out.push({ nome: `Glosado${val(soma(por.glosado, 'glosado'))}`, classe: 'glosado' });
    return out;
  }

  // Lote sempre aberto (como era antes de 26/11), para quem não tem a opção lotesFechados.
  function loteAberto(g){
    const tg = somar(g.linhas.map(l => ({ faturado: l.faturado, recebido: l.recebido, glosado: Math.max(0, l.glosado || 0) })));
    const nGuias = new Set(g.linhas.map(l => l.guia)).size;
    return `
        <section class="lote aberto">
          <header class="lote-cabeca">
            <div class="lote-id">
              ${P.comp ? '' : `<span class="chip comp">${compBR(g.competencia)}</span>`}
              <span class="chip conv">${h(g.convenio)}</span>
              <strong>Lote ${h(g.lote || 'sem número')}</strong>
              ${g.data_lote ? `<span class="quando">${dataBR(g.data_lote)}</span>` : ''}
            </div>
            <div class="lote-tot">
              <span>${nGuias} guia${nGuias === 1 ? '' : 's'}</span>
              <span>Faturado <b>${dinheiro(tg.faturado)}</b></span>
              <span>Recebido <b>${dinheiro(tg.recebido)}</b></span>
              <span class="previsao">${situacaoHtml(g.convenio, situacaoLinhas(g.linhas))}</span>
              ${selo(situacaoLote(g.linhas))}
            </div>
          </header>
          ${tabelaLote(g)}
        </section>`;
  }

  // Guias de um lote (aparece quando o lote é aberto).
  function tabelaLote(g){
    // Gustavo 03/12 (faturasPorConvenio): Tipo, Paciente, Carteirinha, Guia, Data, Código, Procedimento, valores, Situação.
    if (g.semLote) return `
          <div class="rolagem">
          <table class="tabela-faturas por-convenio cartoes-mobile">
            <thead><tr><th>Tipo</th><th>Paciente</th><th>Carteirinha</th><th>Guia</th><th>Data</th><th>Código</th><th>Procedimento</th><th>Faturado</th><th>Recebido</th><th>Glosado</th><th>Situação</th></tr></thead>
            <tbody>
              ${g.linhas.map(l => { const sit = sitLinha(l); return `
                <tr>
                  <td data-r="Tipo">${h(tipoNome(l.tipo))}${l.grau && l.grau !== '00' ? ` <small class="quando">grau ${h(l.grau)}</small>` : ''}</td>
                  <th scope="row" class="c-pac" data-r="">${h(l.paciente || '—')}${l.medico && !P.medico ? `<small class="quando bloco">${h(l.medico)}</small>` : ''}</th>
                  <td class="mono" data-r="Carteirinha">${h(l.carteirinha || '—')}</td>
                  <td class="mono" data-r="Guia">${h(l.guia || '—')}</td>
                  <td class="mono" data-r="Data">${dataBR(l.data)}</td>
                  <td class="mono" data-r="Código">${h(l.codigo || '')}</td>
                  <td class="c-proc" data-r="Procedimento">${h(l.procedimento || '')}${l.qtd && l.qtd !== 1 ? ` <small class="quando">× ${String(l.qtd).replace('.', ',')}</small>` : ''}</td>
                  <td class="num" data-r="Faturado">${dinheiro(l.faturado)}</td>
                  <td class="num" data-r="Recebido">${l.recebido === null ? '—' : dinheiro(l.recebido)}</td>
                  <td class="num" data-r="Glosado">${l.glosado === null ? '—' : dinheiro(Math.max(0, l.glosado))}</td>
                  <td class="c-sit" data-r="Situação">${selo(sit)}${OPC().statusPlanilha ? '' : historicoHtml(l)}</td>
                </tr>${OPC().statusPlanilha ? linhaDetalheGuia(l, 11) : ''}`; }).join('')}
            </tbody>
          </table>
          </div>`;
    return `
          <div class="rolagem">
          <table class="tabela-faturas cartoes-mobile">
            <thead><tr><th>Paciente</th><th>Guia</th><th>Data</th><th>Tipo</th><th>Código</th><th>Procedimento</th><th>Faturado</th><th>Recebido</th><th>Glosado</th><th>Situação</th></tr></thead>
            <tbody>
              ${g.linhas.map(l => { const sit = sitLinha(l); return `
                <tr>
                  <th scope="row" class="c-pac" data-r="">${h(l.paciente || '—')}${l.medico && !P.medico ? `<small class="quando bloco">${h(l.medico)}</small>` : ''}</th>
                  <td class="mono" data-r="Guia">${h(l.guia || '—')}</td>
                  <td class="mono" data-r="Data">${dataBR(l.data)}</td>
                  <td data-r="Tipo">${h(tipoNome(l.tipo))}${l.grau && l.grau !== '00' ? ` <small class="quando">grau ${h(l.grau)}</small>` : ''}</td>
                  <td class="mono" data-r="Código">${h(l.codigo || '')}</td>
                  <td class="c-proc" data-r="Procedimento">${h(l.procedimento || '')}${l.qtd && l.qtd !== 1 ? ` <small class="quando">× ${String(l.qtd).replace('.', ',')}</small>` : ''}</td>
                  <td class="num" data-r="Faturado">${dinheiro(l.faturado)}</td>
                  <td class="num" data-r="Recebido">${l.recebido === null ? '—' : dinheiro(l.recebido)}</td>
                  <td class="num" data-r="Glosado">${l.glosado === null ? '—' : dinheiro(Math.max(0, l.glosado))}</td>
                  <td data-r="Situação">${selo(sit)}${OPC().statusPlanilha ? '' : historicoHtml(l)}</td>
                </tr>${OPC().statusPlanilha ? linhaDetalheGuia(l, 10) : ''}`; }).join('')}
            </tbody>
          </table>
          </div>`;
  }


  function situacaoLote(linhas){
    // Lote com chamado aberto no Bradesco e ainda com valor aguardando (Willian 26-27/11): laranja, com nº e data.
    const comChamado = linhas.find(l => l.chamado && l.chamado.numero);
    if (comChamado && linhas.some(l => l.situacao === 'aguardando')){
      const c = comChamado.chamado;
      return { nome: `${rotuloChamado(c)} nº ${c.numero}${c.aberto_em ? ` · ${dataBR(c.aberto_em)}` : ''}${prazoResposta(c) ? ` · previsão de resposta ${prazoResposta(c)}` : ''}`, classe: 'chamado' };
    }
    if (!OPC().seloLoteRecurso){
      // como era antes de 26/11 (com o selo "Em análise para recurso" de quem tem atencaoEmAnalise)
      const s = new Set(linhas.map(sitLinha));
      if (s.size === 1) return [...s][0];
      if (OPC().atencaoEmAnalise && s.size === 2 && s.has('glosado') && s.has('analise')) return 'analise';
      return s.has('aguardando') ? 'aguardando' : 'parcial'; // lote misto
    }
    // Selo do lote (Gustavo 26/11). Prioridade quando o lote mistura situações:
    //   aguardando pagamento > "Recursado dia dd/mm/aaaa" (recurso sem resposta; o mais recente)
    //   > "Glosa em análise para recurso" (glosa sem recurso: ATENÇÃO ou glosa comum ainda não tratada)
    //   > resposta do recurso ("Pago - recurso recebido" / "Recurso recebido parcial" / "Recurso negado")
    //   > "Glosa aceita - Acatado" > Pago.
    const itens = linhas.map(l => ({ l, r: recursoDaLinha(l) }));
    if (itens.some(x => x.l.situacao === 'aguardando')) return 'aguardando';
    const recursos = itens.filter(x => x.r && x.r.sit.startsWith('rec_'));
    const pendentes = recursos.filter(x => x.r.sit === 'rec_analise');
    if (pendentes.length){
      const d = pendentes.map(x => x.l.recurso_data).filter(Boolean).sort().pop();
      return { nome: d ? `Recursado dia ${dataBR(d)}` : 'Recursado', classe: 'analise' };
    }
    const glosaSemRecurso = itens.some(x => (!x.r || x.r.sit === 'analise') && (x.l.situacao === 'glosado' || x.l.situacao === 'parcial'));
    if (glosaSemRecurso) return { nome: 'Glosa em análise para recurso', classe: 'analise' };
    if (recursos.length){
      const sits = new Set(recursos.map(x => x.r.sit));
      if (sits.size === 1 && sits.has('rec_recebido')) return { nome: 'Pago - recurso recebido', classe: 'pago' };
      if (sits.size === 1 && sits.has('rec_negado')) return { nome: 'Recurso negado', classe: 'glosado' };
      if (sits.size === 1 && sits.has('rec_a_receber')) return 'rec_a_receber';
      return { nome: 'Recurso recebido parcial', classe: 'parcial' };
    }
    if (itens.some(x => x.r && x.r.sit === 'acatada')) return { nome: 'Glosa aceita - Acatado', classe: 'acatada' };
    return 'pago';
  }

  // Sugestão de competência pela data de envio (regra do Willian): enviado até
  // o 5º dia útil do mês = competência anterior; depois = mês vigente. É só
  // sugestão (o campo continua editável). Mesma regra do sync/sincronizar.py.
  function pascoa(ano){
    const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    return new Date(Date.UTC(ano, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1));
  }
  function feriados(ano){
    const iso = d => d.toISOString().slice(0, 10);
    const p = pascoa(ano), mais = n => iso(new Date(p.getTime() + n * 864e5));
    const fixos = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'].map(x => `${ano}-${x}`);
    return new Set([...fixos, mais(-48), mais(-47), mais(-2), mais(60)]); // Carnaval, Sexta Santa, Corpus Christi
  }
  function quintoDiaUtil(ano, mes){
    const fer = feriados(ano);
    let conta = 0;
    for (let dia = 1; dia <= 31; dia++){
      const d = new Date(Date.UTC(ano, mes - 1, dia));
      if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !fer.has(d.toISOString().slice(0, 10)) && ++conta === 5) return dia;
    }
    return 7;
  }
  // Unimed (Voxis) é exceção: competência = o próprio mês de envio.
  function competenciaPelaData(iso, convenio){
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    if (/^UNIMED/.test(String(convenio || ''))) return `${m[1]}-${m[2]}`;
    let ano = Number(m[1]), mes = Number(m[2]);
    if (Number(m[3]) <= quintoDiaUtil(ano, mes)){ mes -= 1; if (!mes){ mes = 12; ano -= 1; } }
    return `${ano}-${String(mes).padStart(2, '0')}`;
  }

  // sit = chave de SITUACOES ou { nome, classe } (selo do lote com recurso)
  const selo = sit => { const s = typeof sit === 'object' && sit ? sit : SITUACOES[sit] || { nome: sit, classe: '' }; return `<span class="sit ${s.classe}">${h(s.nome)}</span>`; };

  // ---------------------------------------------------------------- lançamentos (Gustavo 10/12/2026)
  // Atendimentos que o HOSPITAL UNIMED lançou para o médico em outros convênios (Petrobras, Cassi, Assim, Integral,
  // Particular), pagos pelo espelho da Unimed. Aba LANÇAMENTOS da planilha; a aba só aparece para quem tem linhas.
  // Um bloco FECHADO por competência (mês do lançamento, mais recente primeiro) com lançado, pago e em aberto.
  // Willian/Gustavo 10/12 (2ª versão): a aba também traz os lançamentos UNIMED (Macaé, Intercâmbio Estadual e Nacional)
  // e o status RECURSO (lançado há mais de 2 meses e não pago: abrir recurso) = vermelho forte, conta no em aberto.
  // No topo, cartões por situação (clicáveis, filtram) e filtro de convênio.
  // Gustavo 10/12 (3ª versão): não existe mais PAGO A MENOR (pago a menor = RECURSO; o que vier antigo entra no recurso).
  // O cartão RECURSO junta o fluxo: RECURSO (a abrir) -> RECURSO REALIZADO (data) -> RECURSO PAGO / RECURSO NEGADO.
  // Em aberto = RECURSO, RECURSO REALIZADO, DETALHAMENTO, AGUARDANDO (lançado - o que já foi pago);
  // RECURSO PAGO conta como pago; RECURSO NEGADO = glosa (fora do em aberto).
  const SIT_LANCAMENTO = {
    'PAGO': { nome: 'Pago', classe: 'pago' },
    'RECURSO': { nome: 'Recurso a abrir', classe: 'lanc-recurso' },
    'PAGO A MENOR': { nome: 'Recurso a abrir', classe: 'lanc-recurso' },
    'RECURSO REALIZADO': { nome: 'Recurso realizado', classe: 'recursado' },
    'RECURSO PAGO': { nome: 'Recurso pago', classe: 'pago' },
    'RECURSO NEGADO': { nome: 'Recurso negado', classe: 'lanc-negado' },
    'DETALHAMENTO SOLICITADO': { nome: 'Detalhamento solicitado', classe: 'detalhamento' },
    'AGUARDANDO PAGAMENTO': { nome: 'Aguardando pagamento', classe: 'lanc-aguardando' },
  };
  const CARTOES_LANC = [['PAGO', 'Pago', 'recebido'], ['RECURSO', 'Recurso', 'lanc-recurso'],
    ['DETALHAMENTO SOLICITADO', 'Detalhamento solicitado', 'lanc-detalhe'], ['AGUARDANDO PAGAMENTO', 'Aguardando pagamento', 'areceber']];
  const ETAPAS_RECURSO = [['RECURSO', 'a abrir'], ['RECURSO REALIZADO', 'realizado', 'realizados'], ['RECURSO PAGO', 'pago', 'pagos'], ['RECURSO NEGADO', 'negado', 'negados']];
  // etapa do recurso da linha (null = não é recurso); PAGO A MENOR antigo = recurso a abrir
  const etapaRecurso = l => {
    const st = semAcentoSt(l.status);
    if (st === 'PAGO A MENOR') return 'RECURSO';
    if (!st.startsWith('RECURSO')) return null;
    return ['RECURSO PAGO', 'RECURSO NEGADO', 'RECURSO REALIZADO'].find(e => st.startsWith(e)) || 'RECURSO';
  };
  const grupoLanc = l => etapaRecurso(l) ? 'RECURSO' : semAcentoSt(l.status);
  const ORDEM_CONV_LANC = ['UNIMED MACAE', 'UNIMED INTERCAMBIO ESTADUAL', 'UNIMED INTERCAMBIO NACIONAL', 'PETROBRAS', 'CASSI', 'CONVENIO ASSIM SAUDE', 'INTEGRAL SAUDE', 'PARTICULAR'];
  const NOME_CONV_LANC = { 'UNIMED MACAE': 'Unimed Macaé', 'UNIMED INTERCAMBIO ESTADUAL': 'Unimed Intercâmbio Estadual', 'UNIMED INTERCAMBIO NACIONAL': 'Unimed Intercâmbio Nacional',
    'PETROBRAS': 'Petrobras', 'CASSI': 'Cassi', 'CONVENIO ASSIM SAUDE': 'Assim Saúde', 'INTEGRAL SAUDE': 'Integral Saúde', 'PARTICULAR': 'Particular' };
  const convLanc = c => NOME_CONV_LANC[semAcentoSt(c)] || c || '—';
  const sitLancamento = st => SIT_LANCAMENTO[semAcentoSt(st)] || SIT_LANCAMENTO[etapaRecurso({ status: st }) || ''] || { nome: st || 'Aguardando pagamento', classe: st ? '' : 'lanc-aguardando' };
  const pagoLanc = l => (Number(l.valor_pago) || 0) + (Number(l.recurso_valor_pago) || 0);
  function somarLanc(linhas){
    const t = { lancado: 0, pago: 0, aberto: 0, glosa: 0 };
    linhas.forEach(l => {
      const lanc = Number(l.valor_lancado) || 0, pago = pagoLanc(l), st = semAcentoSt(l.status), et = etapaRecurso(l);
      t.lancado += lanc; t.pago += pago;
      if (et === 'RECURSO NEGADO') t.glosa += Math.max(0, lanc - pago);
      else if (st !== 'PAGO' && et !== 'RECURSO PAGO') t.aberto += Math.max(0, lanc - pago);
    });
    return t;
  }
  // detalhe do recurso embaixo do selo: data do recurso, valor e data do pagamento do recurso
  const detalheRecurso = l => {
    const p = [];
    if (l.recurso_data) p.push(`recurso feito em ${dataBR(l.recurso_data)}`);
    if (l.recurso_valor_pago !== null && l.recurso_valor_pago !== undefined) p.push(`pago no recurso ${dinheiro(l.recurso_valor_pago)}${l.recurso_data_pagamento ? ` em ${dataBR(l.recurso_data_pagamento)}` : ''}`);
    else if (l.recurso_data_pagamento) p.push(`pago no recurso em ${dataBR(l.recurso_data_pagamento)}`);
    return p.length ? `<small class="quando bloco">${h(p.join(' · '))}</small>` : '';
  };

  async function telaLancamentos(){
    const caixa = $('#portal');
    caixa.innerHTML = cabecalho('Lançamentos', 'Atendimentos lançados pelo Hospital Unimed (Unimed e outros convênios: Petrobras, Cassi, Assim, Integral, Particular), pagos pelo espelho da Unimed. Clique no mês para abrir.')
      + `<div id="lanc-topo"></div><div class="pasta"><div id="lanc-lista"><div class="carregando">Carregando…</div></div></div>`;
    try {
      if (!P.lanc) P.lanc = await CF().api('/api/prestador?acao=lancamentos');
    } catch (e){ $('#lanc-lista').innerHTML = `<div class="vazio"><strong>Não deu para carregar</strong>${h(e.message)}</div>`; return; }
    if (P.lancConv === undefined){ P.lancConv = ''; P.lancSit = ''; }
    desenharLancamentos();
  }

  function desenharLancamentos(){
    const todas = P.lanc.linhas || [];
    const alvo = $('#lanc-lista'), topo = $('#lanc-topo');
    if (!todas.length){ alvo.innerHTML = `<div class="vazio"><strong>Nenhum lançamento</strong></div>`; return; }
    const oc = c => { const i = ORDEM_CONV_LANC.indexOf(semAcentoSt(c)); return i < 0 ? ORDEM_CONV_LANC.length : i; };
    const convs = [...new Set(todas.map(l => l.convenio || ''))].sort((a, b) => oc(a) - oc(b) || a.localeCompare(b));
    const doConv = todas.filter(l => !P.lancConv || (l.convenio || '') === P.lancConv);
    if (P.lancSit && !CARTOES_LANC.some(c => c[0] === P.lancSit)) P.lancSit = '';
    const linhas = doConv.filter(l => !P.lancSit || grupoLanc(l) === P.lancSit);
    const cartaoSit = (k, rotulo, ls, classe) => {
      const t = somarLanc(ls), ativo = k ? P.lancSit === k : !P.lancSit;
      const etapas = k === 'RECURSO' ? ETAPAS_RECURSO.map(([e, um, varios]) => { const n = ls.filter(l => etapaRecurso(l) === e).length; return n ? `${n} ${n === 1 || !varios ? um : varios}` : ''; }).filter(Boolean) : [];
      return cartao(rotulo, dinheiro(t.lancado), `${ls.length} lançamento${ls.length === 1 ? '' : 's'}${etapas.length ? ` · ${etapas.join(' · ')}` : ''}${k === 'PAGO' || (k === 'RECURSO' && t.pago >= 0.005) ? ` · pago ${dinheiro(t.pago)}` : ''}`, classe)
        .replace('<div class="cartao ', `<div role="button" tabindex="0" data-lanc-sit="${h(k)}" title="${k ? (ativo ? 'Clique de novo para ver todos' : 'Clique para ver só esses') : 'Ver todos'}" aria-pressed="${ativo}" class="cartao clicavel ${ativo ? 'ativo ' : ''}`);
    };
    topo.innerHTML = `
      <div class="filtros-portal">
        <label class="campo"><span>Convênio</span>
          <select id="lanc-conv"><option value="">Todos</option>${convs.map(c => `<option value="${h(c)}" ${c === P.lancConv ? 'selected' : ''}>${h(convLanc(c))}</option>`).join('')}</select>
        </label>
      </div>
      <div class="cartoes lotes-cartoes lanc-cartoes">
        ${cartaoSit('', 'Total lançado', doConv, 'faturado')}
        ${CARTOES_LANC.map(([k, nome, classe]) => cartaoSit(k, nome, doConv.filter(l => grupoLanc(l) === k), classe)).join('')}
      </div>`;
    $('#lanc-conv').onchange = ev => { P.lancConv = ev.target.value; desenharLancamentos(); };
    $$('[data-lanc-sit]', topo).forEach(c => {
      const ir = () => { const k = c.dataset.lancSit; P.lancSit = k && P.lancSit !== k ? k : ''; desenharLancamentos(); };
      c.onclick = ir;
      c.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); ir(); } };
    });
    if (!linhas.length){ alvo.onclick = null; alvo.innerHTML = `<div class="vazio"><strong>Nada com esse filtro</strong>Mude o convênio ou a situação.</div>`; return; }
    const meses = [];
    const idx = {};
    linhas.forEach(l => { if (!idx[l.competencia]){ idx[l.competencia] = { competencia: l.competencia, linhas: [] }; meses.push(idx[l.competencia]); } idx[l.competencia].linhas.push(l); });
    meses.sort((a, b) => b.competencia.localeCompare(a.competencia));
    const tg = somarLanc(linhas);
    const qtd = v => v === null || v === undefined ? '—' : String(v).replace('.', ',');
    const tabela = m => `
          <div class="rolagem">
          <table class="tabela-faturas tabela-lancamentos cartoes-mobile">
            <thead><tr><th>Data</th><th>Convênio</th><th>Paciente</th><th>Procedimento</th><th>Qtd</th><th>Lançado</th><th>Pago</th><th>Pagamento</th><th>Situação</th><th>Observação</th></tr></thead>
            <tbody>
              ${m.linhas.map(l => `
              <tr>
                <td class="mono" data-r="Data">${dataBR(l.data_lancamento)}</td>
                <td data-r="Convênio">${h(convLanc(l.convenio))}</td>
                <th scope="row" class="c-pac" data-r="">${h(l.paciente || '—')}</th>
                <td class="c-proc" data-r="Procedimento"><span class="mono">${h(l.codigo || '')}</span> ${h(l.procedimento || '')}</td>
                <td class="num" data-r="Qtd">${qtd(l.qtd)}</td>
                <td class="num" data-r="Lançado">${dinheiro(l.valor_lancado)}</td>
                <td class="num" data-r="Pago">${l.valor_pago === null && (l.recurso_valor_pago === null || l.recurso_valor_pago === undefined) ? '—' : dinheiro(pagoLanc(l))}</td>
                <td class="mono" data-r="Pagamento">${l.data_pagamento ? dataBR(l.data_pagamento) : '—'}</td>
                <td data-r="Situação">${selo(sitLancamento(l.status))}${etapaRecurso(l) ? detalheRecurso(l) : ''}</td>
                <td class="c-obs" data-r="Observação">${h(l.observacao || '')}</td>
              </tr>`).join('')}
            </tbody>
          </table>
          </div>`;
    alvo.innerHTML = `
      <div class="pasta-barra"><div class="pasta-resumo"><strong>${linhas.length} lançamento${linhas.length === 1 ? '' : 's'}</strong>${P.lancConv ? ` · ${h(convLanc(P.lancConv))}` : ''}${P.lancSit ? ` · ${h((CARTOES_LANC.find(c => c[0] === P.lancSit) || [, P.lancSit])[1])}` : ''} · lançado ${dinheiro(tg.lancado)} · pago ${dinheiro(tg.pago)} · em aberto ${dinheiro(tg.aberto)}${tg.glosa >= 0.005 ? ` · recurso negado ${dinheiro(tg.glosa)}` : ''}</div></div>
      ${meses.map(m => {
        const aberto = P.lancAbertos.has(m.competencia);
        const t = somarLanc(m.linhas);
        return `
        <section class="lote${aberto ? ' aberto' : ''}" data-lanc="${h(m.competencia)}">
          <button type="button" class="lote-cabeca" aria-expanded="${aberto}" title="${aberto ? 'Fechar' : 'Abrir e ver os lançamentos'}">
            <span class="lote-id"><span class="seta" aria-hidden="true"></span><strong>${h(compNome(m.competencia))}</strong></span>
            <span class="lote-tot">
              <span>${m.linhas.length} lançamento${m.linhas.length === 1 ? '' : 's'}</span>
              <span>Lançado <b>${dinheiro(t.lancado)}</b></span>
              <span>Pago <b>${dinheiro(t.pago)}</b></span>
              <span>Em aberto <b>${dinheiro(t.aberto)}</b></span>
              ${t.glosa >= 0.005 ? `<span>Recurso negado <b>${dinheiro(t.glosa)}</b></span>` : ''}
            </span>
          </button>
          ${aberto ? tabela(m) : ''}
        </section>`;
      }).join('')}`;
    alvo.onclick = ev => {
      const cab = ev.target.closest('.lote-cabeca');
      if (!cab) return;
      const sec = cab.closest('.lote'), k = sec.dataset.lanc;
      const abrir = !sec.classList.contains('aberto');
      if (abrir){ P.lancAbertos.add(k); sec.insertAdjacentHTML('beforeend', tabela(idx[k])); }
      else { P.lancAbertos.delete(k); const t = $('.rolagem', sec); if (t) t.remove(); }
      sec.classList.toggle('aberto', abrir);
      cab.setAttribute('aria-expanded', String(abrir));
      cab.title = abrir ? 'Fechar' : 'Abrir e ver os lançamentos';
    };
  }

  // ---------------------------------------------------------------- Controle de Cirurgias (Willian 30/12/2026, piloto só NILBERTO)
  // Cirurgias dos hospitais, uma COMPETÊNCIA por vez (abre no mês mais recente), com filtro de convênio e cartões por hospital.
  // Situações: PENDENTE DE FATURAMENTO, FATURADO (status do faturamento), AGUARDANDO PAGAMENTO / RECEBIDO (Unimed: faturamento via
  // hospital), REPASSE (com valor), SEM DIREITO AO AUXÍLIO e particular. Dados do sync/cirurgias_nilberto.py. Nada interno aparece aqui.
  const CIR_CLASSE = {
    'PENDENTE DE FATURAMENTO': 'parcial', 'FATURADO': 'pago', 'RECEBIDO': 'pago', 'AGUARDANDO PAGAMENTO': 'aguardando',
    'REPASSE': 'aguardando', 'SEM DIREITO AO AUXÍLIO': 'glosado',
  };
  const ORDEM_HOSP_CIR = ['Hospital Unimed', 'Hospital São João Batista', "Hospital Macaé D'Or"];
  const seloCir = l => selo({ nome: l.situacao.charAt(0) + l.situacao.slice(1).toLowerCase(), classe: CIR_CLASSE[l.situacao] || 'acatada' });
  const nomeConvCir = c => ({ 'SULAMERICA': 'SulAmérica', 'PETROBRAS': 'Petrobras', 'BRADESCO': 'Bradesco', 'UNIMED': 'Unimed', 'UNIMED INTERCAMBIO': 'Unimed Intercâmbio', 'NOTRE DAME': 'Notre Dame', 'PARTICULAR': 'Particular', 'AMIL': 'Amil', 'MEDISERVICE': 'Mediservice' })[c] || c || '';
  const nCir = ls => new Set(ls.map(l => l.cirurgia_id || l.data + l.paciente)).size;   // cirurgias, não linhas (uma linha por código)
  const somarCir = ls => ls.reduce((t, l) => { t.fat += l.faturado || 0; t.rec += l.recebido || 0; t.glo += l.glosado || 0; t.rep += l.repasse_valor || 0; return t; }, { fat: 0, rec: 0, glo: 0, rep: 0 });
  // Quadradinhos: chave, rótulo, filtro, valor (null = só a quantidade)
  const CIR_QUADROS = [
    ['FATURADO', 'Faturado', l => l.situacao === 'FATURADO', t => t.fat],
    ['RECEBIDO', 'Recebido', l => (l.recebido || 0) >= 0.005, t => t.rec],
    ['GLOSADO', 'Glosado', l => (l.glosado || 0) >= 0.005, t => t.glo],
    ['AGUARDANDO', 'Aguardando pagamento', l => l.situacao === 'AGUARDANDO PAGAMENTO', t => t.fat],
    ['PENDENTE', 'Pendente de faturamento', l => l.situacao === 'PENDENTE DE FATURAMENTO', null],
    ['REPASSE', 'Repasse', l => l.situacao === 'REPASSE', t => t.rep],
    ['SEMDIREITO', 'Sem direito ao auxílio', l => l.situacao === 'SEM DIREITO AO AUXÍLIO', null],
    ['PARTICULAR', 'Particular', l => l.situacao === 'RECEBIDO PARTICULAR', null],
  ];
  const filtroQuadro = k => (CIR_QUADROS.find(q => q[0] === k) || [])[2] || (() => true);

  async function telaCirurgias(){
    const caixa = $('#portal');
    caixa.innerHTML = cabecalho('Controle de Cirurgias', 'Suas cirurgias nos hospitais (Hospital Unimed, Hospital São João Batista e Macaé D\'Or). Escolha a competência e o convênio; clique no hospital ou num quadradinho para filtrar a lista.')
      + `<div id="cir-topo"></div><div class="pasta"><div id="cir-lista"><div class="carregando">Carregando…</div></div></div>`;
    try {
      if (!P.cir) P.cir = await CF().api('/api/prestador?acao=cirurgias');
    } catch (e){ $('#cir-lista').innerHTML = `<div class="vazio"><strong>Não deu para carregar</strong>${h(e.message)}</div>`; return; }
    if (P.cirHosp === undefined) P.cirHosp = '';
    const meses = [...new Set((P.cir.linhas || []).map(l => l.data.slice(0, 7)))].sort().reverse();
    if (!P.cirComp || !meses.includes(P.cirComp)) P.cirComp = meses[0] || '';   // abre no mês mais recente
    desenharCirurgias();
  }

  function desenharCirurgias(){
    const todas = P.cir.linhas || [];
    const alvo = $('#cir-lista'), topo = $('#cir-topo');
    if (!todas.length){ alvo.innerHTML = `<div class="vazio"><strong>Nenhuma cirurgia</strong></div>`; return; }
    const meses = [...new Set(todas.map(l => l.data.slice(0, 7)))].sort().reverse();
    const doMes = todas.filter(l => l.data.slice(0, 7) === P.cirComp);
    const convs = [...new Set(doMes.map(l => l.convenio || ''))].sort((a, b) => a.localeCompare(b));
    if (P.cirConv && !convs.includes(P.cirConv)) P.cirConv = '';
    const doConv = doMes.filter(l => !P.cirConv || (l.convenio || '') === P.cirConv);
    const hospitais = [...new Set(todas.map(l => l.hospital))].sort((a, b) => { const i = ORDEM_HOSP_CIR.indexOf(a), j = ORDEM_HOSP_CIR.indexOf(b); return (i < 0 ? 9 : i) - (j < 0 ? 9 : j) || a.localeCompare(b); });
    const linhas = doConv.filter(l => (!P.cirHosp || l.hospital === P.cirHosp) && (!P.cirSit || filtroQuadro(P.cirSit)(l)));
    // Hospitais: quadrado simples (nome + nº de cirurgias), clicável (filtra a lista). Cartões gerais: uma vez só, seguem competência, convênio e hospital.
    const quadradoHosp = (hosp, ls) => {
      const n = nCir(ls), ativo = P.cirHosp === hosp;
      return `<div role="button" tabindex="0" class="cir-hosp-q${ativo ? ' ativo' : ''}" data-cir-h="${h(hosp)}" aria-pressed="${ativo}" title="${hosp ? 'Clique para ver só este hospital' : 'Ver todos os hospitais'}"><span class="rotulo">${h(hosp || 'Todos')}</span><strong>${n}</strong><small>cirurgia${n === 1 ? '' : 's'}</small></div>`;
    };
    const baseCartoes = doConv.filter(l => !P.cirHosp || l.hospital === P.cirHosp);
    const CARTOES_CIR = ['FATURADO', 'RECEBIDO', 'AGUARDANDO', 'GLOSADO', 'PENDENTE', 'REPASSE'];
    const cartaoGeral = k => {
      const [, rotulo, f, val] = CIR_QUADROS.find(q => q[0] === k);
      const q = baseCartoes.filter(f), tq = somarCir(q), n = nCir(q), ativo = P.cirSit === k;
      return `<div role="button" tabindex="0" class="cartao clicavel cir-cartao q-${k.toLowerCase()}${ativo ? ' ativo' : ''}" data-cir-sit="${k}" aria-pressed="${ativo}" title="${ativo ? 'Clique de novo para ver todas' : 'Clique para ver só essas'}"><span class="rotulo">${h(rotulo)}</span><strong class="valor">${val ? dinheiro(val(tq)) : n}</strong><small>${val ? `${n} cirurgia${n === 1 ? '' : 's'}` : `cirurgia${n === 1 ? '' : 's'}`}</small></div>`;
    };
    topo.innerHTML = `
      <div class="filtros-portal">
        <label class="campo"><span>Competência</span>
          <select id="cir-comp">${meses.map(m => `<option value="${m}" ${m === P.cirComp ? 'selected' : ''}>${h(compNome(m))}</option>`).join('')}</select>
        </label>
        <label class="campo"><span>Convênio</span>
          <select id="cir-conv"><option value="">Todos</option>${convs.map(c => `<option value="${h(c)}" ${c === P.cirConv ? 'selected' : ''}>${h(nomeConvCir(c))}</option>`).join('')}</select>
        </label>
      </div>
      <div class="cir-hospitais">${quadradoHosp('', doConv)}${hospitais.map(x => quadradoHosp(x, doConv.filter(l => l.hospital === x))).join('')}</div>
      <div class="cartoes cir-cartoes">${CARTOES_CIR.map(cartaoGeral).join('')}</div>`;
    $('#cir-comp').onchange = ev => { P.cirComp = ev.target.value; desenharCirurgias(); };
    $('#cir-conv').onchange = ev => { P.cirConv = ev.target.value; desenharCirurgias(); };
    $$('[data-cir-h]', topo).forEach(c => {
      const ir = () => { const hosp = c.dataset.cirH; P.cirHosp = P.cirHosp === hosp ? '' : hosp; desenharCirurgias(); };
      c.onclick = ir;
      c.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); ir(); } };
    });
    $$('[data-cir-sit]', topo).forEach(c => {
      const ir = () => { const k = c.dataset.cirSit; P.cirSit = P.cirSit === k ? '' : k; desenharCirurgias(); };
      c.onclick = ir;
      c.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); ir(); } };
    });
    if (!linhas.length){ alvo.innerHTML = `<div class="vazio"><strong>Nada com esse filtro</strong>Mude a competência, o convênio, o hospital ou a situação.</div>`; return; }
    const statusCelula = l => [l.status_fat, l.detalhe, l.lote && !String(l.detalhe || '').includes(l.lote) ? `Lote ${l.lote}` : '', l.guia ? `Guia ${l.guia}` : ''].filter(Boolean).map(x => h(x)).join('<br>');
    const tg = somarCir(linhas);
    alvo.innerHTML = `
      <div class="pasta-barra"><div class="pasta-resumo"><strong>${h(compNome(P.cirComp))}</strong> · ${nCir(linhas)} cirurgia${nCir(linhas) === 1 ? '' : 's'}${P.cirHosp ? ` · ${h(P.cirHosp)}` : ''}${P.cirConv ? ` · ${h(nomeConvCir(P.cirConv))}` : ''} · faturado ${dinheiro(tg.fat)} · recebido ${dinheiro(tg.rec)}${tg.glo >= 0.005 ? ` · glosado ${dinheiro(tg.glo)}` : ''}${tg.rep >= 0.005 ? ` · repasse ${dinheiro(tg.rep)}` : ''}${P.cir.atualizado_em ? ` · atualizado em ${h(new Date(P.cir.atualizado_em).toLocaleDateString('pt-BR'))}` : ''}</div></div>
      <div class="rolagem">
        <table class="tabela-faturas tabela-cirurgias cartoes-mobile">
          <thead><tr><th>Data</th><th>Hospital</th><th>Paciente</th><th>Convênio</th><th>Código</th><th>Procedimento</th><th>Função</th><th>Situação</th><th>Status do faturamento / motivo</th><th>Faturado</th><th>Recebido</th><th>Repasse</th></tr></thead>
          <tbody>
            ${linhas.map((l, i) => {
              const nova = i === 0 || linhas[i - 1].cirurgia_id !== l.cirurgia_id;   // 1ª linha da cirurgia mostra os dados dela
              return `
            <tr${nova ? '' : ' class="cir-cont"'}>
              <td class="mono" data-r="Data">${nova ? dataBR(l.data) + (l.hora ? `<small class="quando bloco">${h(l.hora)}</small>` : '') : ''}</td>
              <td data-r="Hospital">${nova ? h(l.hospital || '') : ''}</td>
              <th scope="row" class="c-pac" data-r="">${nova ? h(l.paciente || '—') : ''}</th>
              <td data-r="Convênio">${nova ? h(nomeConvCir(l.convenio)) : ''}</td>
              <td class="mono" data-r="Código">${h(l.codigo || '—')}</td>
              <td class="c-proc" data-r="Procedimento">${h(l.procedimento || '')}</td>
              <td data-r="Função">${nova ? h(l.funcao || '') : ''}</td>
              <td data-r="Situação">${seloCir(l)}</td>
              <td class="c-obs" data-r="Status">${statusCelula(l)}</td>
              <td class="num" data-r="Faturado">${l.faturado >= 0.005 ? dinheiro(l.faturado) : '—'}</td>
              <td class="num" data-r="Recebido">${l.recebido >= 0.005 ? dinheiro(l.recebido) : '—'}${l.data_pagamento && l.recebido >= 0.005 ? `<small class="quando bloco">${dataBR(l.data_pagamento)}</small>` : ''}</td>
              <td class="num" data-r="Repasse">${l.situacao === 'REPASSE' && l.repasse_valor !== null && l.repasse_valor !== undefined ? dinheiro(l.repasse_valor) : '—'}</td>
            </tr>`; }).join('')}
          </tbody>
        </table>
      </div>`;
  }

  // ---------------------------------------------------------------- protocolos e repasses
  async function telaDocumentos(categoria){
    const caixa = $('#portal');
    const titulo = { protocolo: 'Protocolos de envio', espelho: 'Espelhos de pagamento' }[categoria] || 'Documentos de repasse';
    const sub = {
      protocolo: 'Comprovantes do envio das suas faturas aos convênios.',
      espelho: 'Espelhos e demonstrativos de pagamento dos convênios, pela competência do pagamento.',
    }[categoria] || 'Relatórios de repasse e espelhos de pagamento.';
    caixa.innerHTML = cabecalho(titulo, sub) + `<div id="docs"><div class="carregando">Carregando…</div></div>`;
    try {
      if (!P.docs[categoria]) P.docs[categoria] = (await CF().api(`/api/documentos?acao=lista&categoria=${categoria}${qMedico()}`)).documentos;
    } catch (e){ $('#docs').innerHTML = `<div class="vazio"><strong>Não deu para carregar</strong>${h(e.message)}</div>`; return; }
    const docs = P.docs[categoria];
    const comps = Array.from(new Set(docs.map(d => d.competencia))).sort().reverse();
    const convs = Array.from(new Set(docs.map(d => d.convenio).filter(Boolean))).sort();
    const filtroDoc = P[`filtro_${categoria}`] || (P[`filtro_${categoria}`] = { comp: '', conv: '' });
    const desenhar = () => {
      const lista = docs.filter(d => (!filtroDoc.comp || d.competencia === filtroDoc.comp) && (!filtroDoc.conv || d.convenio === filtroDoc.conv));
      const porComp = {};
      lista.forEach(d => (porComp[d.competencia] = porComp[d.competencia] || []).push(d));
      // Espelhos: por convênio, executante, tipo e Seq/quinzena em ordem (Seq 1, 2, 3…).
      if (categoria === 'espelho') Object.values(porComp).forEach(l => l.sort((a, b) =>
        [a.convenio, a.medico, a.tipo, a.data_envio || '', a.numero].join('|').localeCompare([b.convenio, b.medico, b.tipo, b.data_envio || '', b.numero].join('|'), 'pt-BR', { numeric: true })));
      $('#docs-lista').innerHTML = lista.length ? Object.keys(porComp).sort().reverse().map(c => `
        <section class="painel grupo-docs">
          <h3>${h(compNome(c))}</h3>
          <ul class="docs">${porComp[c].map(d => itemDocumento(d)).join('')}</ul>
        </section>`).join('')
        : `<div class="painel vazio"><strong>Nenhum documento${docs.length ? ' com esse filtro' : ' ainda'}</strong>${docs.length ? 'Mude o filtro.' : 'Quando a Faturas Med anexar, eles aparecem aqui.'}</div>`;
    };
    $('#docs').innerHTML = `
      <div class="filtros-portal">
        <label class="campo"><span>Competência</span><select id="d-comp"><option value="">Todas</option>${comps.map(c => `<option value="${c}" ${filtroDoc.comp === c ? 'selected' : ''}>${compBR(c)}</option>`).join('')}</select></label>
        ${convs.length ? `<label class="campo"><span>Convênio</span><select id="d-conv"><option value="">Todos</option>${convs.map(c => `<option ${filtroDoc.conv === c ? 'selected' : ''}>${h(c)}</option>`).join('')}</select></label>` : ''}
        ${seletorMedico('d-med')}
      </div>
      <div id="docs-lista"></div>`;
    $('#d-comp').onchange = ev => { filtroDoc.comp = ev.target.value; desenhar(); };
    if ($('#d-conv')) $('#d-conv').onchange = ev => { filtroDoc.conv = ev.target.value; desenhar(); };
    if ($('#d-med')) $('#d-med').onchange = ev => trocarMedico(ev.target.value);
    desenhar();
  }

  function itemDocumento(d){
    // Espelho: título montado dos campos ("Unimed · Analítico · 10/2026 · Seq 1").
    const espelho = d.categoria === 'espelho';
    const titulo = d.categoria === 'protocolo'
      ? `Protocolo ${h(d.numero)}`
      : espelho ? h([CONVENIO_NOME[d.convenio] || d.convenio, d.tipo, compBR(d.competencia), d.numero].filter(Boolean).join(' · ')) : h(d.tipo || 'Documento');
    const meta = [
      d.convenio ? `<span class="chip conv">${h(d.convenio)}</span>` : '',
      d.medico ? `<span class="chip med">${h(d.medico)}</span>` : '',
      d.data_envio ? `<span>${d.categoria === 'protocolo' ? 'enviado em' : espelho ? 'pago em' : 'de'} ${dataBR(d.data_envio)}</span>` : '',
      d.categoria === 'protocolo' ? (d.lote_pago ? '<span class="sit pago">pago</span>'
        : d.previsao ? `<span class="previsao">previsão de pagamento <b>${dataBR(d.previsao)}</b></span>` : '<span class="quando">sem previsão de pagamento</span>') : '',
    ].filter(Boolean).join('');
    return `
      <li class="${d.excluido_em ? 'excluido' : ''}">
        <span class="pdf-ico" aria-hidden="true">PDF</span>
        <div class="doc-info">
          <strong>${titulo}</strong>
          <div class="doc-meta">${meta}</div>
          <small class="doc-nome" title="${h(d.nome_original)}">${espelho ? '' : h(d.nome_original) + ' · '}${CF().tamanhoBR(d.tamanho)}</small>
          ${d.observacao ? `<small class="doc-obs">${h(d.observacao)}</small>` : ''}
        </div>
        ${d.excluido_em ? '' : `<div class="doc-acoes">
          <a class="botao secundario pequeno" href="/api/documentos?id=${d.id}" target="_blank" rel="noopener">Abrir</a>
          <a class="botao primario pequeno" href="/api/documentos?id=${d.id}&baixar=1" data-baixar="${d.id}">Baixar</a>
        </div>`}
      </li>`;
  }


  // ---------------------------------------------------------------- pacientes de cada protocolo (Willian 22/12/2026)
  // Capa do protocolo + listagem: data, paciente, guia, procedimento, faturado, recebido (com a data do pagamento) e glosa.
  // Vem do banco (planilha do prestador): conforme for pago, o recebido aparece sozinho.
  async function buscarPacientes(ids, prestadorId){
    if (!ids.length) return {};
    const out = {};
    for (let i = 0; i < ids.length; i += 60){
      const r = await CF().api(`/api/prestador?acao=protocolo-pacientes&prestador=${prestadorId}&docs=${ids.slice(i, i + 60).join(',')}`);
      Object.assign(out, r.pacientes || {});
    }
    return out;
  }
  // Ordem dos médicos na listagem (Willian 22/12: Angiomed = Rafael primeiro, depois Fábio); os outros em ordem alfabética.
  const ORDEM_MEDICOS_LISTA = { 'ANGIOMED': ['RAFAEL', 'FABIO'] };
  function gruposPacientes(linhas, prestadorNome = ''){
    const g = [];
    const porChave = new Map();
    for (const l of linhas){
      // Unimed: separa pela operadora (Unimed Macaé / Intercâmbio)
      const conv = /^UNIMED$/i.test(l.convenio || '') && l.operadora ? l.operadora : l.convenio;
      const chave = [conv || '', l.medico || ''].join('|');
      let x = porChave.get(chave);
      if (!x){ x = { chave, convenio: conv, medico: l.medico, linhas: [] }; porChave.set(chave, x); g.push(x); }
      x.linhas.push(l);
    }
    const peso = c => /INTERC/i.test(c || '') ? 1 : 0;   // Unimed: Macaé antes do Intercâmbio
    g.forEach(x => x.linhas.sort((a, b) => String(a.data || '').localeCompare(String(b.data || '')) || String(a.paciente || '').localeCompare(String(b.paciente || ''))));
    const ordem = ORDEM_MEDICOS_LISTA[String(prestadorNome || '').toUpperCase()] || [];
    const pos = m => { const i = ordem.findIndex(o => String(m || '').toUpperCase().includes(o)); return i < 0 ? ordem.length : i; };
    return g.sort((a, b) => pos(a.medico) - pos(b.medico) || String(a.medico || '').localeCompare(String(b.medico || '')) || peso(a.convenio) - peso(b.convenio));
  }
  function htmlPacientes(linhas){
    if (!linhas || !linhas.length) return '<p class="folha-vazio">Nenhum paciente deste protocolo nas planilhas ainda.</p>';
    const tot = { f: 0, r: 0, g: 0 };
    const corpo = gruposPacientes(linhas).map(gr => {
      const linhasHtml = gr.linhas.map(l => {
        tot.f += +l.faturado || 0; tot.r += +l.recebido || 0; tot.g += Math.max(+l.glosado || 0, 0);
        return `<tr><td>${l.data ? dataBR(l.data) : ''}</td><td>${h(l.paciente || '')}</td><td>${h(l.guia || l.senha || '')}</td>
          <td>${h([l.codigo, l.procedimento].filter(Boolean).join(' - '))}</td><td class="n">${l.qtd ?? ''}</td>
          <td class="n">${dinheiro(l.faturado)}</td><td class="n">${l.recebido ? dinheiro(l.recebido) : ''}</td>
          <td class="n">${l.glosado > 0 ? dinheiro(l.glosado) : ''}</td><td>${l.data_pagamento ? dataBR(l.data_pagamento) : ''}</td></tr>`;
      }).join('');
      return `<tr class="novo-conv"><td class="conv" colspan="9">${h([gr.convenio, gr.medico].filter(Boolean).join(' · '))}</td></tr>${linhasHtml}`;
    }).join('');
    return `<div class="folha-rolagem"><table class="folha-tabela pacientes-prot">
      <thead><tr><th>Data</th><th>Paciente</th><th>Guia</th><th>Procedimento</th><th class="n">Qtd</th><th class="n">Faturado</th><th class="n">Recebido</th><th class="n">Glosa</th><th>Pago em</th></tr></thead>
      <tbody>${corpo}</tbody>
      <tfoot><tr><td colspan="5">Total</td><td class="n">${dinheiro(tot.f)}</td><td class="n">${dinheiro(tot.r)}</td><td class="n">${dinheiro(tot.g)}</td><td></td></tr></tfoot>
    </table></div>`;
  }
  // Páginas de listagem no PDF (paisagem), logo depois da capa.
  async function pdfListagem(doc, d, linhas, prestadorNome){
    const { StandardFonts, rgb } = window.PDFLib;
    const fonte = await doc.embedFont(StandardFonts.Helvetica), negrito = await doc.embedFont(StandardFonts.HelveticaBold);
    const cor = hex => rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);
    const AZUL = cor('#0B60B5'), TINTA = cor('#0D2440'), CINZA = cor('#5E6772'), CLARO = cor('#E7F0FA'), LINHA = cor('#D5DFEA'), VERDE = cor('#1B7F4B'), BRANCO = rgb(1, 1, 1);
    const t = s => String(s ?? '').replace(/[^\x20-\x7E\xA0-\xFF–—•…‘’“”]/g, '?');
    const W = 841.89, H = 595.28, M = 30;
    const larg = (s, f, tam) => f.widthOfTextAtSize(t(s), tam);
    const caber = (s, f, tam, w) => { s = String(s ?? ''); if (larg(s, f, tam) <= w) return s; while (s.length > 1 && larg(s + '…', f, tam) > w) s = s.slice(0, -1); return s + '…'; };
    let pg, y;
    const tx = (s, x, yy, { f = fonte, tam = 8, c = TINTA, dir = false } = {}) => { s = t(s); pg.drawText(s, { x: dir ? x - larg(s, f, tam) : x, y: yy, size: tam, font: f, color: c }); };
    const C = { data: M + 4, pac: 84, guia: 236, proc: 318, qtd: 566, fat: 634, rec: 702, glo: 760, pago: 768 };
    const titulo = `Protocolo ${d.numero} · ${d.convenio || ''}${d.medico ? ' · ' + d.medico : ''} · ${compBR(d.competencia)}`;
    const cab = () => {
      pg.drawRectangle({ x: M, y: y - 7, width: W - 2 * M, height: 20, color: CLARO });
      [['DATA', C.data], ['PACIENTE', C.pac], ['GUIA', C.guia], ['PROCEDIMENTO', C.proc], ['PAGO EM', C.pago]].forEach(([r, x]) => tx(r, x, y, { f: negrito, tam: 7, c: CINZA }));
      [['QTD', C.qtd], ['FATURADO', C.fat], ['RECEBIDO', C.rec], ['GLOSA', C.glo]].forEach(([r, x]) => tx(r, x, y, { f: negrito, tam: 7, c: CINZA, dir: true }));
      y -= 20;
    };
    const nova = () => {
      pg = doc.addPage([W, H]); y = H - M - 6;
      tx('RELAÇÃO DE PACIENTES DO PROTOCOLO', M, y, { f: negrito, tam: 12, c: AZUL });
      tx(caber(`${prestadorNome} · ${titulo}`, negrito, 9, W - 2 * M), M, y - 15, { f: negrito, tam: 9 });
      pg.drawRectangle({ x: M, y: y - 23, width: W - 2 * M, height: 2, color: AZUL });
      y -= 42; cab();
      tx(RODAPE_EMPRESA, W / 2 - larg(RODAPE_EMPRESA, fonte, 7) / 2, 18, { tam: 7, c: CINZA });
    };
    nova();
    if (!linhas || !linhas.length){ tx('Nenhum paciente deste protocolo nas planilhas ainda.', M, y, { c: CINZA, tam: 9 }); return; }
    const tot = { f: 0, r: 0, g: 0 };
    let medAnt = null, primeiro = true;
    const grupos = gruposPacientes(linhas, prestadorNome);
    // Willian 29/12: protocolo da clínica com mais de um médico (ex. Angiomed Unimed) = UM protocolo
    // e UMA LISTAGEM POR MÉDICO executante: cada uma com o nome do médico no topo e o total dela.
    const variosMed = !d.medico && new Set(grupos.map(g => g.medico || '')).size > 1;
    const totMed = { f: 0, r: 0, g: 0 };
    const barraTotal = (rot, v) => {
      if (y < 50) nova();
      pg.drawRectangle({ x: M, y: y - 7, width: W - 2 * M, height: 20, color: TINTA });
      tx(rot, M + 8, y, { f: negrito, tam: 9, c: BRANCO });
      tx(dinheiro(v.f), C.fat, y, { f: negrito, tam: 8.5, c: BRANCO, dir: true });
      tx(dinheiro(v.r), C.rec, y, { f: negrito, tam: 8.5, c: BRANCO, dir: true });
      tx(dinheiro(v.g), C.glo, y, { f: negrito, tam: 8.5, c: BRANCO, dir: true });
      y -= 28;
    };
    for (const gr of grupos){
      // Willian 22/12: cada médico começa em página nova; grupo que passa de página repete o título; subtotal por grupo
      const trocou = !primeiro && (gr.medico || '') !== medAnt;
      if (variosMed && trocou){ barraTotal(`TOTAL ${medAnt}`, totMed); totMed.f = totMed.r = totMed.g = 0; }
      if (trocou || y < 90) nova();
      if (variosMed && (primeiro || trocou)){
        tx(caber(`LISTAGEM DE ATENDIMENTOS · ${gr.medico || 'SEM MÉDICO'}`, negrito, 11, W - 2 * M), M + 4, y, { f: negrito, tam: 11, c: TINTA }); y -= 18;
      }
      primeiro = false; medAnt = gr.medico || '';
      const nomeGr = [gr.convenio, gr.medico].filter(Boolean).join(' · ');
      const tituloGr = cont => { tx(caber(nomeGr + (cont ? ' (continuação)' : ''), negrito, 8.5, W - 2 * M), M + 4, y, { f: negrito, tam: 8.5, c: AZUL }); y -= 13; };
      tituloGr(false);
      const sub = { f: 0, r: 0, g: 0, n: 0 };
      for (const l of gr.linhas){
        if (y < 50){ nova(); tituloGr(true); }
        sub.f += +l.faturado || 0; sub.r += +l.recebido || 0; sub.g += Math.max(+l.glosado || 0, 0); sub.n++;
        tot.f += +l.faturado || 0; tot.r += +l.recebido || 0; tot.g += Math.max(+l.glosado || 0, 0);
        totMed.f += +l.faturado || 0; totMed.r += +l.recebido || 0; totMed.g += Math.max(+l.glosado || 0, 0);
        tx(l.data ? dataBR(l.data) : '', C.data, y);
        tx(caber(l.paciente || '', fonte, 8, C.guia - C.pac - 6), C.pac, y);
        tx(caber(l.guia || l.senha || '', fonte, 8, C.proc - C.guia - 6), C.guia, y);
        tx(caber([l.codigo, l.procedimento].filter(Boolean).join(' - '), fonte, 8, C.qtd - C.proc - 22), C.proc, y);
        tx(l.qtd ?? '', C.qtd, y, { dir: true });
        tx(dinheiro(l.faturado), C.fat, y, { dir: true });
        if (l.recebido) tx(dinheiro(l.recebido), C.rec, y, { dir: true, c: VERDE });
        if (l.glosado > 0) tx(dinheiro(l.glosado), C.glo, y, { dir: true });
        if (l.data_pagamento) tx(dataBR(l.data_pagamento), C.pago, y, { c: VERDE });
        y -= 4; pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: LINHA }); y -= 10;
      }
      if (y < 50){ nova(); tituloGr(true); }
      pg.drawRectangle({ x: M, y: y - 5, width: W - 2 * M, height: 16, color: CLARO });
      tx(caber(`Subtotal ${nomeGr} · ${sub.n} procedimento${sub.n === 1 ? '' : 's'}`, negrito, 8, C.qtd - C.pac - 10), C.pac, y, { f: negrito });
      tx(dinheiro(sub.f), C.fat, y, { f: negrito, dir: true });
      if (sub.r) tx(dinheiro(sub.r), C.rec, y, { f: negrito, dir: true, c: VERDE });
      if (sub.g) tx(dinheiro(sub.g), C.glo, y, { f: negrito, dir: true });
      y -= 24;
    }
    if (variosMed){ barraTotal(`TOTAL ${medAnt}`, totMed); barraTotal('TOTAL DO PROTOCOLO', tot); return; }
    barraTotal('TOTAL', tot);
  }
  async function pdfProtocoloComPacientes(d, botao){
    if (botao) botao.disabled = true;
    try {
      await carregarPdfLib();
      const { PDFDocument } = window.PDFLib;
      const doc = await PDFDocument.create();
      const resp = await fetch(`/api/documentos?id=${d.id}`, { credentials: 'same-origin' });
      if (resp.ok){
        const pdf = await PDFDocument.load(await resp.arrayBuffer(), { ignoreEncryption: true });
        (await doc.copyPages(pdf, pdf.getPageIndices())).forEach(p => doc.addPage(p));
      }
      const pac = await buscarPacientes([d.id], d.prestador_id);
      await pdfListagem(doc, d, pac[d.id] || [], d.prestador_nome || '');
      const url = URL.createObjectURL(new Blob([await doc.save()], { type: 'application/pdf' }));
      if (!window.open(url, '_blank')){ const a = document.createElement('a'); a.href = url; a.download = `PROTOCOLO ${d.numero} - PACIENTES.pdf`; document.body.appendChild(a); a.click(); a.remove(); }
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    } catch (e){ console.error(e); CF().aviso(e.message || 'Não deu para gerar o PDF.', true); }
    finally { if (botao) botao.disabled = false; }
  }

  // ---------------------------------------------------------------- resumo mensal de faturamento
  // Folha única da competência: para cada convênio e tipo de lote, guias,
  // faturado, recebido, glosado, a receber, % de glosa e previsão de pagamento,
  // com subtotal por convênio e total (Willian 23/11: mesmas colunas e mesmas
  // contas do painel — glosa negativa da Unimed não conta; a receber = faturado
  // das linhas sem recebido e sem glosa). Sem os protocolos dos portais.
  // O prestador vê na aba "Resumo"; a equipe abre pelo botão "Resumo" do prestador.
  // Situação do grupo / lote (Willian 23/11): "Pago em …", "Aguardando pagamento dia …"
  // (Bradesco não tem data certa: "… até …"), misto = as duas coisas, sem data = "(sem data)".
  // s = { n_pagos, n_aguardando, tudo_glosado, pago_de, data_pagamento, previsao }
  const ddmm = iso => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '';
  function situacaoGrupo(convenio, s){
    if (s.situacao_fixa) return { partes: [s.situacao_fixa], classe: s.situacao_classe || 'aguardando' };   // REPASSE HOSPITAL (Nilberto, Willian 30/12)
    const aguarda = s.previsao ? `${/^BRADESCO/i.test(convenio || '') ? 'até' : 'dia'} ${dataBR(s.previsao)}` : '(sem data)';
    const ate = s.data_pagamento;
    if (!s.n_aguardando){
      if (s.tudo_glosado) return { partes: ['Glosado'], classe: 'glosado' };
      if (!ate) return { partes: ['Pago'], classe: 'pago' };
      return { partes: [s.pago_de && s.pago_de !== ate ? `Pago em ${ddmm(s.pago_de)} a ${dataBR(ate)}` : `Pago em ${dataBR(ate)}`], classe: 'pago' };
    }
    if (!s.n_pagos) return { partes: [`Aguardando pagamento ${aguarda}`], classe: 'aguardando' };
    return { partes: [ate ? `Pago em ${ddmm(ate)}` : 'Parte paga', `resto aguardando ${aguarda}`], classe: 'misto' };
  }
  // Mesmos números para um lote da aba Faturas (a partir das linhas).
  function situacaoLinhas(linhas){
    const pagos = linhas.filter(l => l.situacao !== 'aguardando'), aguard = linhas.filter(l => l.situacao === 'aguardando');
    const datas = pagos.map(l => l.data_pagamento).filter(Boolean).sort();
    return {
      n_pagos: pagos.length, n_aguardando: aguard.length, tudo_glosado: linhas.length > 0 && linhas.every(l => l.situacao === 'glosado'),
      pago_de: datas[0] || null, data_pagamento: datas[datas.length - 1] || null,
      previsao: aguard.map(l => l.previsao).filter(Boolean).sort().pop() || null,
    };
  }
  const situacaoHtml = (convenio, s) => { const x = situacaoGrupo(convenio, s); return x.partes.map(p => `<span>${h(p)}</span>`).join(' · '); };
  const pctGlosa = g => g.faturado > 0 ? (g.glosado / g.faturado) * 100 : 0;
  const RODAPE_EMPRESA = 'Faturas Med · Avenida Rui Barbosa, 1011, Sl 205 e 206, Centro – Macaé/RJ · www.faturasmed.com.br · (22) 2213-0101 · WhatsApp (22) 99877-5196';
  const NOTA_RESUMO = 'Glosado = faturado e não pago pelo convênio (pagamento acima do faturado não conta como glosa). A receber = faturado ainda sem pagamento e sem glosa. % glosa = glosado ÷ faturado. Situação: "Pago em" = data do pagamento; "Aguardando pagamento dia" = data prevista; Bradesco não tem data certa, por isso "até" (prazo máximo).';
  // Linhas da folha (tela e PDF): grupo convênio × tipo, subtotal do convênio quando há mais de um tipo.
  function linhasResumo(r){
    const sub = {};
    (r.por_convenio || []).forEach(c => { sub[c.convenio] = c; });
    const out = [];
    agruparResumo(r.grupos).forEach(([conv, gs]) => {
      gs.forEach((g, i) => out.push({ tipo: 'grupo', primeira: i === 0, g }));
      // Willian 15/12: sem a linha de Subtotal do convênio (tela e PDF, todos os prestadores)
    });
    return out;
  }
  const totalResumo = r => (r.por_convenio && r.por_convenio.length ? somaResumo(r.por_convenio) : somaResumo(r.grupos));
  // Opção blocosPF (Willian 16/12, HS ENDOSCOPIA): o Resumo sai em DOIS blocos, cada um com o seu total — a clínica
  // (convênios sem " PF") e o Humberto PF (convênios terminados em " PF") —, sem somar tudo num total só.
  function blocosResumo(r){
    if (!OPC().blocosPF) return null;
    const pf = c => / PF$/.test(String(c || ''));
    const sub = f => ({ ...r, grupos: r.grupos.filter(g => f(g.convenio)), por_convenio: (r.por_convenio || []).filter(c => f(c.convenio)), por_medico: [] });
    return [{ titulo: OPC().blocosPF.clinica || 'Clínica', r: sub(c => !pf(c)) }, { titulo: OPC().blocosPF.pf || 'Pessoa física', r: sub(pf) }]
      .filter(b => b.r.grupos.length);
  }

  // Resumo por procedimento (CLINICAR, Gustavo 11/12/2026 — modelo relatorios\clinicar\capa_clinicar.py): por convênio,
  // cada procedimento com atendimentos, valor e valor unitário, a situação/previsão de pagamento do convênio, subtotal do
  // convênio e total geral. Mesma conta do Painel e de Faturas (r.procedimentos, api/prestador.js acao=resumo).
  const NOTA_PROC = 'Atendimento = mesmo paciente no mesmo convênio e na mesma data (dois procedimentos no mesmo dia contam separados). Valor unitário = valor certo do procedimento no convênio (SulAmérica PSG: preço do plano). "Valor diferente" = atendimento cujo total não bate com o valor certo, para conferência.';
  function linhasProc(r){
    const p = r.procedimentos, ordem = p.ordem || [];
    const oi = t => { const i = ordem.indexOf(t); return i < 0 ? ordem.length : i; };
    const por = {};
    p.linhas.forEach(l => { (por[l.convenio] = por[l.convenio] || []).push(l); });
    const out = [];
    let tq = 0, tv = 0;
    Object.keys(por).sort().forEach(conv => {
      const ls = por[conv].slice().sort((a, b) => oi(a.tipo) - oi(b.tipo) || (a.diferente ? 1 : 0) - (b.diferente ? 1 : 0) || (a.unitario || 0) - (b.unitario || 0));
      let q = 0, v = 0;
      ls.forEach((l, i) => {
        q += l.qtd; v += l.valor;
        const nome = l.tipo === 'OUTROS' ? `Outros${l.codigos && l.codigos.length ? ` (${l.codigos.join(', ')})` : ''}` : l.diferente ? `${nomeProc(l.tipo)} – valor diferente (conferir)` : l.variante ? `${nomeProc(l.tipo)} – ${l.variante}` : nomeProc(l.tipo);
        out.push({ tipo: 'linha', primeira: i === 0, n: ls.length, convenio: conv, nome, qtd: l.qtd, valor: l.valor, unitario: l.tipo === 'OUTROS' || l.diferente ? null : l.unitario, diferente: !!l.diferente,
          sit: i === 0 ? situacaoGrupo(conv, (p.situacao || {})[conv] || (p.situacao || {})[conv.replace(/ (ESTADUAL|NACIONAL)$/, '')] || { n_pagos: 0, n_aguardando: 1 }) : null });
      });
      if (ls.length > 1) out.push({ tipo: 'sub', convenio: conv, qtd: q, valor: v });
      tq += q; tv += v;
    });
    return { linhas: out, qtd: tq, valor: tv };
  }
  function htmlFolhaProc(r, medico){
    const gerado = new Date(r.gerado_em), lp = linhasProc(r);
    return `
        <header class="folha-cabeca">
          <img src="img/logo.svg" alt="Faturas Med" class="folha-logo">
          <div class="folha-titulo">
            <h1>Resumo mensal de faturamento</h1>
            <p><span>Prestador</span><strong>${h(r.prestador.nome)}</strong></p>
            ${medico ? `<p><span>Executante</span><strong>${h(nomeMedico(medico))}</strong></p>` : ''}
            <p><span>Mês</span><strong>${h(compNome(r.mes))}</strong></p>
          </div>
        </header>
        ${lp.linhas.length ? `
        <div class="folha-rolagem">
        <table class="folha-tabela folha-proc">
          <thead><tr><th>Convênio</th><th>Procedimento</th><th class="n">Atendimentos</th><th class="n">Valor</th><th class="n">Valor unitário</th></tr></thead>
          <tbody>${lp.linhas.map(l => l.tipo === 'sub'
            ? `<tr class="subtotal"><td></td><td>Total ${h(CONVENIO_NOME[l.convenio] || l.convenio)}</td><td class="n">${l.qtd}</td><td class="n">${dinheiro(l.valor)}</td><td></td></tr>`
            : `<tr class="${l.primeira ? 'novo-conv' : ''}${l.diferente ? ' proc-dif' : ''}">
              <td class="conv">${l.primeira ? h(CONVENIO_NOME[l.convenio] || l.convenio) : ''}</td>
              <td>${h(l.nome)}</td>
              <td class="n">${l.qtd}</td><td class="n">${dinheiro(l.valor)}</td><td class="n">${l.unitario !== null ? dinheiro(l.unitario) : '—'}</td>
            </tr>`).join('')}</tbody>
          <tfoot><tr><td colspan="2">Total</td><td class="n">${lp.qtd}</td><td class="n">${dinheiro(lp.valor)}</td><td></td></tr></tfoot>
        </table>
        </div>` : `<p class="folha-vazio">Nada faturado nesta competência.</p>`}
        <div class="folha-total">
          <span>Total faturado · ${lp.qtd} atendimento${lp.qtd === 1 ? '' : 's'}</span>
          <strong>${dinheiro(lp.valor)}</strong>
        </div>
        <p class="folha-nota">${h(NOTA_PROC)}</p>
        <footer class="folha-rodape">${h(RODAPE_EMPRESA)}<br>gerado em ${h(CF().quandoBR(gerado))}</footer>`;
  }

  function htmlFolha(r, medico){
    if (r.procedimentos) return htmlFolhaProc(r, medico);
    const total = totalResumo(r);
    const gerado = new Date(r.gerado_em);
    const valores = g => `<td class="n">${g.guias}</td><td class="n">${dinheiro(g.faturado)}</td><td class="n">${dinheiro(g.recebido)}</td><td class="n">${dinheiro(g.glosado)}</td><td class="n">${dinheiro(g.a_receber)}</td><td class="n">${pct(pctGlosa(g))}</td>`;
    const cabValores = '<th class="n">Guias</th><th class="n">Faturado</th><th class="n">Recebido</th><th class="n">Glosado</th><th class="n">A receber</th><th class="n">% glosa</th>';
    const corpoFolha = (r, titulo) => { const total = totalResumo(r); return `
        ${titulo ? `<section class="folha-conv"><h2>${h(titulo)}</h2></section>` : ''}
        ${r.grupos.length ? `
        <div class="folha-rolagem">
        <table class="folha-tabela">
          <thead><tr><th>Convênio</th><th>Tipo do lote</th>${cabValores}<th class="sit-txt">Situação</th></tr></thead>
          <tbody>${linhasResumo(r).map(l => l.tipo === 'sub'
            ? `<tr class="subtotal"><td></td><td>Subtotal</td>${valores(l.g)}<td></td></tr>`
            : `<tr class="${l.primeira ? 'novo-conv' : ''}">
              <td class="conv">${l.primeira ? h(l.g.convenio) : ''}</td>
              <td>${h(tipoNome(l.g.tipo))}</td>
              ${valores(l.g)}
              <td class="sit-txt ${situacaoGrupo(l.g.convenio, l.g).classe}">${situacaoHtml(l.g.convenio, l.g)}</td>
            </tr>`).join('')}</tbody>
          <tfoot><tr><td colspan="2">Total</td>${valores(total)}<td></td></tr></tfoot>
        </table>
        </div>` : `<p class="folha-vazio">Nada faturado nesta competência.</p>`}
        ${!OPC().semPorExecutante && r.por_medico && r.por_medico.length > 1 ? `
        <section class="folha-conv">
          <h2>Por médico e convênio</h2>
          <div class="folha-rolagem">
          <table class="folha-tabela">
            <thead><tr><th>Médico / convênio</th><th>Tipo do lote</th>${cabValores}<th class="sit-txt">Situação</th></tr></thead>
            <tbody>${r.por_medico.map(gm => {   // Willian 22/12: cada médico separado por convênio e tipo, com o total dele
              const lm = (r.por_medico_conv || []).filter(x => (x.medico || '') === (gm.medico || ''));
              return `<tr class="novo-conv"><td class="conv" colspan="9">${h(gm.medico || 'Sem executante informado')}</td></tr>`
                + lm.map(g => `<tr><td>${h(g.convenio)}</td><td>${h(tipoNome(g.tipo))}</td>${valores(g)}<td class="sit-txt ${situacaoGrupo(g.convenio, g).classe}">${situacaoHtml(g.convenio, g)}</td></tr>`).join('')
                + `<tr class="subtotal"><td></td><td>Total do médico</td>${valores(gm)}<td></td></tr>`;
            }).join('')}</tbody>
          </table>
          </div>
        </section>` : ''}
        <div class="folha-total">
          <span>Total faturado · ${total.guias} guia${total.guias === 1 ? '' : 's'}</span>
          <strong>${dinheiro(total.faturado)}</strong>
        </div>
`; };
    return `
        <div class="${r.resumo_opcoes && r.resumo_opcoes.centralizado ? 'folha-centro' : ''}">
        <header class="folha-cabeca">
          <img src="img/logo.svg" alt="Faturas Med" class="folha-logo">
          <div class="folha-titulo">
            <h1>Resumo mensal de faturamento</h1>
            <p><span>Prestador</span><strong>${h(r.prestador.nome)}</strong></p>
            ${medico ? `<p><span>Executante</span><strong>${h(nomeMedico(medico))}</strong></p>` : ''}
            <p><span>Mês</span><strong>${h(compNome(r.mes))}</strong></p>
          </div>
        </header>
        ${(blocosResumo(r) || [{ titulo: null, r }]).map(bl => corpoFolha(bl.r, bl.titulo)).join('')}
        ${''/* Willian 30/12: Cirurgias do mes so no PDF 'com capas', nao na tela */}
        ${r.resumo_opcoes && r.resumo_opcoes.sem_nota ? '' : `<p class="folha-nota">${h(NOTA_RESUMO)}</p>`}
        <footer class="folha-rodape">${h(RODAPE_EMPRESA)}<br>gerado em ${h(CF().quandoBR(gerado))}</footer>
        </div>`;
  }

  // capas = anexa os PDFs dos protocolos da competência (só quando o prestador
  // pede para imprimir); abrir = abre numa aba para imprimir em vez de baixar.
  async function baixarResumo(r, medico, botao, status, { capas = false, abrir = false, prestadorId = null } = {}){
    if (botao) botao.disabled = true;
    // celular (sem "Salvar como"): caixa fixa na tela, porque o status fica lá
    // embaixo da folha e não se vê (Willian 29/12: "clico e não abre nada")
    const celular = !abrir && !window.showSaveFilePicker && !!navigator.canShare;
    let caixaCel = null;
    if (celular){
      caixaCel = document.createElement('div');
      caixaCel.style.cssText = 'position:fixed;left:12px;right:12px;bottom:16px;z-index:9999;background:#fff;border:1px solid #c9d3e0;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.25);padding:14px;font-size:15px;text-align:center';
      caixaCel.textContent = 'Montando o PDF…';
      document.body.appendChild(caixaCel);
    }
    const aviso = t => { if (status) status.textContent = t; if (caixaCel && t) caixaCel.textContent = t; };
    const nome = `RESUMO ${compBR(r.mes).replace('/', '-')} - ${r.prestador.nome}${medico && medico !== '-' ? ' - ' + medico : ''}${capas ? ' - COM CAPAS' : ''}.pdf`;
    // Willian 23/12: salvar pela janela "Salvar como" (o arquivo vai direto para a
    // pasta, sem passar pela lista de downloads do Chrome, que manda o link "blob:"
    // junto quando o arquivo é arrastado/compartilhado no WhatsApp). A janela tem
    // que abrir no clique, antes de montar o PDF. Sem suporte = download normal.
    let destino = null;
    if (!abrir && window.showSaveFilePicker){
      try {
        destino = await window.showSaveFilePicker({ suggestedName: nome, startIn: 'downloads', types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }] });
      } catch (e){
        if (e && e.name === 'AbortError'){ if (botao) botao.disabled = false; return; }
        destino = null;
      }
    }
    try {
      let protocolos = [];
      if (capas){
        aviso('Buscando os protocolos…');
        const q = (prestadorId ? `&prestador=${prestadorId}` : '') + (medico ? `&medico=${encodeURIComponent(medico)}` : '');
        const docs = await CF().api(`/api/documentos?acao=lista&categoria=protocolo${q}`);
        protocolos = docs.documentos.filter(d => d.competencia === r.mes && (!prestadorId || d.prestador_id === prestadorId)).sort(ordemProtocolo);
      }
      const { bytes, paginas, falhas } = await gerarPdfResumo(Object.assign({}, r, { _comCapas: !!capas }), aviso, protocolos);
      let salvo = false;
      if (destino){
        try { const w = await destino.createWritable(); await w.write(new Blob([bytes], { type: 'application/pdf' })); await w.close(); salvo = true; }
        catch (e){ console.error(e); }
      }
      // Willian 29/12: no celular o download virava página blob: e o compartilhar
      // do navegador mandava o link junto. Lá o PDF pronto ganha o botão
      // "Compartilhar", que manda SÓ o arquivo (WhatsApp mostra só o nome).
      if (caixaCel){
        const arq = new File([bytes], nome, { type: 'application/pdf' });
        if (navigator.canShare({ files: [arq] })){
          caixaCel.innerHTML = '';
          const t = document.createElement('div'); t.style.marginBottom = '10px'; t.textContent = `Pronto: ${nome}`;
          const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'botao primario'; bt.textContent = 'Compartilhar'; bt.style.marginRight = '8px';
          const bf = document.createElement('button'); bf.type = 'button'; bf.className = 'botao fantasma'; bf.textContent = 'Fechar';
          bt.onclick = () => navigator.share({ files: [arq] }).then(() => caixaCel.remove()).catch(e => { if (!e || e.name !== 'AbortError') CF().aviso('Não deu para compartilhar: ' + ((e && e.message) || ''), true); });
          bf.onclick = () => caixaCel.remove();
          caixaCel.append(t, bt, bf);
          caixaCel = null;
          if (status) status.textContent = `Pronto: ${nome}`;
          return;
        }
        caixaCel.remove(); caixaCel = null;
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      let aberto = null;
      if (abrir) aberto = window.open(url, '_blank');
      if (!aberto && !salvo){
        const a = document.createElement('a');
        a.href = url; a.download = nome;
        document.body.appendChild(a); a.click(); a.remove();
      }
      setTimeout(() => URL.revokeObjectURL(url), 120000);
      aviso(`Pronto: ${nome} (${paginas} página${paginas === 1 ? '' : 's'})${capas && !protocolos.length ? ' — sem capas: nenhum protocolo desta competência foi anexado na aba Protocolos' : capas ? ` — ${protocolos.length} capa${protocolos.length === 1 ? '' : 's'}` : ''}${falhas && falhas.length ? ` — não deu para anexar: ${falhas.join(', ')}` : ''}`);
      if (capas && !protocolos.length) CF().aviso('Nenhum protocolo desta competência está anexado no sistema. As capas vêm dos PDFs que a equipe anexa em Protocolos.', true);
    } catch (e){
      console.error(e);
      if (status) status.textContent = '';
      CF().aviso(e.message || 'Não deu para gerar o PDF.', true);
    } finally { if (botao) botao.disabled = false; if (caixaCel) caixaCel.remove(); }
  }

  // Aba "Resumo" do prestador.
  async function telaResumo(){
    const caixa = $('#portal');
    const comps = competenciasPainel();
    if (!comps.length){
      caixa.innerHTML = cabecalho('Resumo de faturamento', '') + `<div class="painel vazio"><strong>Ainda não há faturamento aqui</strong>O resumo aparece depois da sincronização das planilhas.</div>`;
      return;
    }
    if (!P.comp || !comps.includes(P.comp)) P.comp = comps[0];
    caixa.innerHTML = `
      ${cabecalho('Resumo de faturamento', OPC().painelTipos ? `Só ${h(OPC().painelTipos.map(tipoNome).join(', '))}: o que foi faturado no mês, por convênio: recebido, glosado, a receber e até quando cada um tem para pagar.` : 'O que foi faturado no mês, por convênio e tipo de lote: recebido, glosado, a receber e até quando cada um tem para pagar.', `
      <div class="filtros-portal">
        <label class="campo"><span>Competência</span>
          <select id="f-comp">${comps.map(c => `<option value="${c}" ${c === P.comp ? 'selected' : ''}>${compBR(c)}</option>`).join('')}</select>
        </label>
        ${seletorMedico('f-med')}
        <button type="button" class="botao primario" id="btn-baixar-resumo" disabled>Baixar PDF</button>
        <button type="button" class="botao secundario" id="btn-capas-resumo" disabled title="Baixa o resumo com os protocolos de envio da competência atrás, para imprimir">Baixar com as capas</button>
      </div>`)}
      <div class="resumo-aba"><article class="folha" id="folha"><div class="carregando">Carregando…</div></article></div>
      <p class="resumo-status" id="r-status" aria-live="polite"></p>`;
    $('#f-comp').onchange = ev => { P.comp = ev.target.value; telaResumo(); };
    const fm = $('#f-med'); if (fm) fm.onchange = ev => trocarMedico(ev.target.value);
    const comp = P.comp;
    let r;
    try { r = await CF().api(`/api/prestador?acao=resumo&mes=${comp}${qMedico()}`); }
    catch (e){ $('#folha').innerHTML = `<div class="vazio"><strong>Não deu para carregar</strong>${h(e.message)}</div>`; return; }
    if (P.comp !== comp || P.aba !== 'resumo') return;
    $('#folha').innerHTML = htmlFolha(r, P.medico);
    const b = $('#btn-baixar-resumo'), bc = $('#btn-capas-resumo');
    b.disabled = false; bc.disabled = false;
    b.onclick = () => baixarResumo(r, P.medico, b, $('#r-status'));
    bc.onclick = () => baixarResumo(r, P.medico, bc, $('#r-status'), { capas: true });
  }

  // Equipe: resumo de um prestador numa tela por cima (com competência e médico).
  async function abrirResumo(comp, prestadorId, baixar = true, medico = ''){
    const tela = $('#resumo');
    const comps = P && P.painel && !prestadorId ? competenciasPainel() : [comp];
    tela.hidden = false;
    document.body.classList.add('com-resumo');
    tela.innerHTML = `<div class="resumo-barra"><span>Carregando o resumo…</span></div>`;
    let r;
    try {
      const q = (prestadorId ? `&prestador=${prestadorId}` : '') + (medico ? `&medico=${encodeURIComponent(medico)}` : '');
      r = await CF().api(`/api/prestador?acao=resumo&mes=${comp}${q}`);
    } catch (e){ CF().aviso(e.message, true); fecharResumo(); return; }
    tela.innerHTML = `
      <div class="resumo-barra nao-imprimir">
        <label class="campo"><span>Competência</span>
          <select id="r-comp">${comps.map(c => `<option value="${c}" ${c === comp ? 'selected' : ''}>${compBR(c)}</option>`).join('')}</select>
        </label>
        ${r.medicos && r.medicos.length ? `
        <label class="campo"><span>Executante</span>
          <select id="r-med">
            <option value="" ${!medico ? 'selected' : ''}>Todos (clínica inteira)</option>
            ${r.medicos.map(m => `<option value="${h(m)}" ${m === medico ? 'selected' : ''}>${h(m)}</option>`).join('')}
            ${r.sem_medico ? `<option value="-" ${medico === '-' ? 'selected' : ''}>Sem executante informado</option>` : ''}
          </select>
        </label>` : ''}
        <div class="resumo-botoes">
          <button type="button" class="botao primario" id="r-baixar">Baixar PDF</button>
          <button type="button" class="botao secundario" id="r-capas">Baixar com as capas</button>
          <button type="button" class="botao fantasma" id="r-fechar">Fechar</button>
        </div>
        <p class="resumo-status" id="r-status" aria-live="polite"></p>
      </div>
      <article class="folha" id="folha">${htmlFolha(r, medico)}</article>`;
    const botao = $('#r-baixar');
    $('#r-fechar').onclick = fecharResumo;
    botao.onclick = () => baixarResumo(r, medico, botao, $('#r-status'));
    $('#r-capas').onclick = () => baixarResumo(r, medico, $('#r-capas'), $('#r-status'), { capas: true, prestadorId });
    $('#r-comp').onchange = ev => abrirResumo(ev.target.value, prestadorId, false, medico);
    if ($('#r-med')) $('#r-med').onchange = ev => abrirResumo(comp, prestadorId, false, ev.target.value);
    tela.scrollTop = 0;
    botao.focus();
    if (baixar) baixarResumo(r, medico, botao, $('#r-status'));
  }

  const ordemProtocolo = (a, b) => (a.convenio || '').localeCompare(b.convenio || '', 'pt-BR')
    || String(a.data_envio || '').localeCompare(String(b.data_envio || '')) || String(a.numero).localeCompare(String(b.numero)) || a.id - b.id;
  function agruparResumo(grupos){
    const por = {};
    grupos.forEach(g => (por[g.convenio] = por[g.convenio] || []).push(g));
    return Object.entries(por);
  }
  const somaResumo = gs => gs.reduce((s, g) => ({
    guias: s.guias + g.guias, faturado: s.faturado + g.faturado, recebido: s.recebido + (g.recebido || 0),
    glosado: s.glosado + (g.glosado || 0), a_receber: s.a_receber + (g.a_receber || 0),
  }), { guias: 0, faturado: 0, recebido: 0, glosado: 0, a_receber: 0 });

  function fecharResumo(){
    const tela = $('#resumo');
    tela.hidden = true; tela.innerHTML = '';
    document.body.classList.remove('com-resumo');
  }
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('#resumo').hidden) fecharResumo(); });

  function carregarPdfLib(){
    if (window.PDFLib) return Promise.resolve();
    return new Promise((ok, falha) => {
      const s = document.createElement('script');
      s.src = 'js/vendor/pdf-lib.min.js';
      s.onload = ok;
      s.onerror = () => falha(new Error('Não deu para carregar o gerador de PDF. Confira a internet.'));
      document.head.appendChild(s);
    });
  }

  // A logo é SVG (só caminhos): vira PNG num canvas para entrar no PDF.
  async function logoPng(){
    const svg = (await (await fetch('img/logo.svg')).text()).replace('<svg', '<svg width="1640" height="320"');
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = 1640; c.height = 320;
      c.getContext('2d').drawImage(img, 0, 0, 1640, 320);
      const blob = await new Promise(ok => c.toBlob(ok, 'image/png'));
      return new Uint8Array(await blob.arrayBuffer());
    } finally { URL.revokeObjectURL(url); }
  }

  // Tabela "Cirurgias do mês" no Resumo (Willian 30/12/2026, piloto NILBERTO): r.cirurgias_mes (api acao=resumo), uma linha por código.
  const hospCurto = x => String(x || '').replace(/^Hospital /, '');
  const sitCirTxt = l => l.situacao.charAt(0) + l.situacao.slice(1).toLowerCase();
  const statusCirTxt = l => [l.status_fat, l.detalhe, l.lote && !String(l.detalhe || '').includes(l.lote) ? `Lote ${l.lote}` : '', l.guia ? `Guia ${l.guia}` : ''].filter(Boolean);
  const somaCirR = ls => ls.reduce((t, l) => { t.fat += l.faturado || 0; t.rec += l.recebido || 0; t.rep += l.situacao === 'REPASSE' ? (l.repasse_valor || 0) : 0; return t; }, { fat: 0, rec: 0, rep: 0 });
  // Willian 30/12/2026: primeiro o bloco das cirurgias (faturadas, recebidas, aguardando, pendentes, sem direito, particular) com subtotal;
  // depois, à parte, o bloco "Repasses" (situação REPASSE) com o subtotal do repasse.
  function cirurgiasResumoHtml(r){
    const ls = r.cirurgias_mes;
    if (!ls || !ls.length) return '';
    const tabela = (lista, ehRepasse) => {
      if (!lista.length) return '';
      const t = somaCirR(lista);
      return `
          <div class="folha-rolagem">
          <table class="folha-tabela tabela-cirurgias-resumo">
            <thead><tr><th>Data</th><th>Hospital</th><th>Paciente</th><th>Convênio</th><th>Código</th><th>Procedimento</th><th>Função</th><th>Situação</th><th>Status do faturamento / motivo</th><th class="num">Faturado</th><th class="num">Recebido</th><th class="num">Repasse</th></tr></thead>
            <tbody>${lista.map((l, i) => {
              const nova = i === 0 || lista[i - 1].cirurgia_id !== l.cirurgia_id;
              return `<tr${nova ? '' : ' class="cir-cont"'}><td>${nova ? dataBR(l.data) : ''}</td><td>${nova ? h(l.hospital || '') : ''}</td><td>${nova ? h(l.paciente || '') : ''}</td><td>${nova ? h(nomeConvCir(l.convenio)) : ''}</td>`
                + `<td>${h(l.codigo || '—')}</td><td>${h(l.procedimento || '')}</td><td>${nova ? h(l.funcao || '') : ''}</td><td>${h(sitCirTxt(l))}</td><td>${statusCirTxt(l).map(x => h(x)).join('<br>')}</td>`
                + `<td class="num">${l.faturado >= 0.005 ? dinheiro(l.faturado) : '—'}</td><td class="num">${l.recebido >= 0.005 ? dinheiro(l.recebido) : '—'}</td>`
                + `<td class="num">${l.situacao === 'REPASSE' && l.repasse_valor !== null && l.repasse_valor !== undefined ? dinheiro(l.repasse_valor) : '—'}</td></tr>`;
            }).join('')}</tbody>
            <tfoot><tr class="subtotal"><td colspan="9">${ehRepasse ? 'Subtotal do repasse' : 'Subtotal'}</td><td class="num">${ehRepasse ? '' : dinheiro(t.fat)}</td><td class="num">${ehRepasse ? '' : dinheiro(t.rec)}</td><td class="num">${ehRepasse ? dinheiro(t.rep) : ''}</td></tr></tfoot>
          </table>
          </div>`;
    };
    const demais = ls.filter(l => l.situacao !== 'REPASSE'), rep = ls.filter(l => l.situacao === 'REPASSE');
    return `
        <section class="folha-conv">
          <h2>Cirurgias do mês</h2>
          ${tabela(demais, false)}
          ${rep.length ? `<h2 class="cir-sub-h">Repasses</h2>${tabela(rep, true)}` : ''}
        </section>`;
  }

  async function gerarPdfResumo(r, aviso, protocolos = []){
    aviso('Preparando o PDF…');
    await carregarPdfLib();
    const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
    const doc = await PDFDocument.create();
    const medicoPdf = r.medico ? nomeMedico(r.medico) : '';
    doc.setTitle(`Resumo mensal de faturamento ${compBR(r.mes)} - ${r.prestador.nome}${medicoPdf ? ' - ' + medicoPdf : ''}`);
    doc.setAuthor('Faturas Med');
    const fonte = await doc.embedFont(StandardFonts.Helvetica);
    const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
    let logo = null;
    try { logo = await doc.embedPng(await logoPng()); } catch (e){ console.warn('logo', e); }

    const cor = hex => rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);
    const AZUL = cor('#0B60B5'), TINTA = cor('#0D2440'), CINZA = cor('#5E6772'), CLARO = cor('#E7F0FA'), LINHA = cor('#D5DFEA'), FINA = cor('#EBF0F5'), VERDE = cor('#1B7F4B');
    const t = s => String(s ?? '').replace(/[^\x20-\x7E\xA0-\xFF–—•…‘’“”]/g, '?');
    // Paisagem (A4 deitada): cabem as 9 colunas inteiras.
    // CLINICAR (procedimentos): a folha é desenhada inteira numa página alta e depois reduzida para caber em UMA A4 (Gustavo 11/12).
    const A4 = 595.28;
    const W = 841.89, M = 40;
    let H = A4;
    // Folha da CLINICAR: página bem alta (nunca quebra), rodapé logo abaixo da nota; no fim corta e reduz para UMA A4.
    if (r.procedimentos) H = 1200 + linhasProc(r).linhas.length * 17;
    const larg = (s, f, tam) => f.widthOfTextAtSize(t(s), tam);
    let pagina, y;
    const texto = (s, x, yy, { f = fonte, tam = 10, c = TINTA, alinhar = 'esq' } = {}) => {
      const w = larg(s, f, tam);
      pagina.drawText(t(s), { x: alinhar === 'dir' ? x - w : alinhar === 'centro' ? x - w / 2 : x, y: yy, size: tam, font: f, color: c });
    };
    const rodape = () => {
      texto(RODAPE_EMPRESA, W / 2, 36, { tam: 7.5, c: CINZA, alinhar: 'centro' });
      texto(`gerado em ${CF().quandoBR(new Date(r.gerado_em))}`, W / 2, 25, { tam: 7, c: CINZA, alinhar: 'centro' });
    };
    const novaPagina = (primeira) => {
      pagina = doc.addPage([W, H]);
      y = H - M;
      if (primeira){
        if (logo){ const lw = 170, lh = lw * logo.height / logo.width; pagina.drawImage(logo, { x: M, y: y - lh, width: lw, height: lh }); }
        texto('RESUMO MENSAL DE FATURAMENTO', W - M, y - 14, { f: negrito, tam: 14, c: AZUL, alinhar: 'dir' });
        const linhaCab = (rot, val, yy) => {
          const wv = larg(val, negrito, 10.5);
          texto(val, W - M, yy, { f: negrito, tam: 10.5, alinhar: 'dir' });
          texto(rot, W - M - wv - 8, yy, { tam: 8, c: CINZA, alinhar: 'dir' });
        };
        linhaCab('PRESTADOR', r.prestador.nome, y - 32);
        if (medicoPdf){ linhaCab('MÉDICO', medicoPdf, y - 47); linhaCab('MÊS', compNome(r.mes).toUpperCase(), y - 62); y -= 77; }
        else { linhaCab('MÊS', compNome(r.mes).toUpperCase(), y - 47); y -= 62; }
      } else {
        texto(`Resumo mensal de faturamento · ${r.prestador.nome}${medicoPdf ? ' · ' + medicoPdf : ''} · ${compBR(r.mes)}`, M, y - 10, { f: negrito, tam: 10, c: AZUL });
        y -= 20;
      }
      pagina.drawRectangle({ x: M, y, width: W - 2 * M, height: 2.5, color: AZUL });
      y -= 26;
      if (!r.procedimentos) rodape();
    };
    const espaco = precisa => { if (y - precisa < 70) novaPagina(false); };

    novaPagina(true);
    const CENTRO = !!(r.resumo_opcoes && r.resumo_opcoes.centralizado);   // Willian 30/12 (NILBERTO): tudo centralizado
    const caberP = (s, f, tam, w) => { s = String(s); if (larg(s, f, tam) <= w) return s; while (s.length > 1 && larg(s + '…', f, tam) > w) s = s.slice(0, -1); return s + '…'; };
    if (r.procedimentos){
      // CLINICAR (Gustavo 11/12): Convênio | Procedimento | Atendimentos | Valor | Valor unitário | Previsão de pagamento
      const lp = linhasProc(r);
      const pC = M + 8, pP = 205, pQ = 420, pV = 497, pU = 572, pS = 588, pF = W - M - 6;
      const cab = () => {
        pagina.drawRectangle({ x: M, y: y - 9, width: W - 2 * M, height: 26, color: CLARO });
        texto('CONVÊNIO', pC, y, { f: negrito, tam: 7.5, c: CINZA });
        texto('PROCEDIMENTO', pP, y, { f: negrito, tam: 7.5, c: CINZA });
        texto('ATENDIMENTOS', pQ, y, { f: negrito, tam: 7.5, c: CINZA, alinhar: 'dir' });
        texto('VALOR', pV, y, { f: negrito, tam: 7.5, c: CINZA, alinhar: 'dir' });
        texto('VALOR UNITÁRIO', pU, y, { f: negrito, tam: 7.5, c: CINZA, alinhar: 'dir' });
        texto('PREVISÃO DE PAGAMENTO', pS, y, { f: negrito, tam: 7.5, c: CINZA });
        y -= 25;
      };
      if (!lp.linhas.length){ texto('Nada faturado nesta competência.', M, y, { c: CINZA }); y -= 24; }
      else {
        cab();
        let convAtual = null;
        for (const l of lp.linhas){
          if (y - 16 < 70){ novaPagina(false); cab(); convAtual = null; }
          if (l.tipo === 'sub'){
            pagina.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 18, color: FINA });
            texto(caberP(`Total ${CONVENIO_NOME[l.convenio] || l.convenio}`, negrito, 9, pQ - pP - 40), pP, y, { f: negrito, tam: 9 });
            texto(String(l.qtd), pQ, y, { f: negrito, tam: 9, alinhar: 'dir' });
            texto(dinheiro(l.valor), pV, y, { f: negrito, tam: 9, alinhar: 'dir' });
          } else {
            if (l.primeira || l.convenio !== convAtual) texto(caberP(CONVENIO_NOME[l.convenio] || l.convenio, negrito, 9, pP - pC - 6), pC, y, { f: negrito, tam: 9 });
            texto(caberP(l.nome, fonte, 9, pQ - pP - 40), pP, y, { tam: 9, c: l.diferente ? cor('#9A4D0C') : TINTA });
            texto(String(l.qtd), pQ, y, { tam: 9, alinhar: 'dir' });
            texto(dinheiro(l.valor), pV, y, { tam: 9, alinhar: 'dir' });
            texto(l.unitario !== null ? dinheiro(l.unitario) : '—', pU, y, { tam: 9, alinhar: 'dir' });
            if (l.sit) texto(caberP(l.sit.partes.join(' · '), fonte, 8.5, pF - pS), pS, y, { tam: 8.5, c: l.sit.classe === 'pago' ? VERDE : TINTA });
            convAtual = l.convenio;
          }
          y -= 5; pagina.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: LINHA }); y -= 12;
        }
      }
      y -= 10;
      espaco(40);
      const BRANCO = rgb(1, 1, 1);
      pagina.drawRectangle({ x: M, y: y - 11, width: W - 2 * M, height: 30, color: TINTA });
      texto('TOTAL', M + 14, y, { f: negrito, tam: 10.5, c: BRANCO });
      texto(String(lp.qtd), pQ, y, { f: negrito, tam: 9.5, c: BRANCO, alinhar: 'dir' });
      texto(dinheiro(lp.valor), pV, y, { f: negrito, tam: 9.5, c: BRANCO, alinhar: 'dir' });
      y -= 44;
    } else {
    // Colunas: Convênio | Tipo do lote | Guias | Faturado | Recebido | Glosado | A receber | % glosa | Situação
    const xConv = M + 8, xTipo = 160, xSit = 602, xFim = W - M - 6;
    const COLS = [  // números alinhados à direita
      { rot: 'GUIAS', x: 262, v: g => String(g.guias) },
      { rot: 'FATURADO', x: 337, v: g => dinheiro(g.faturado) },
      { rot: 'RECEBIDO', x: 410, v: g => dinheiro(g.recebido) },
      { rot: 'GLOSADO', x: 478, v: g => dinheiro(g.glosado) },
      { rot: 'A RECEBER', x: 548, v: g => dinheiro(g.a_receber) },
      { rot: '% GLOSA', x: 590, v: g => pct(pctGlosa(g)) },
    ];
    COLS.forEach((c, i) => { c.cx = [246, 300, 374, 444, 513, 569][i]; });
    const cabecalhoTabela = (primeiro = 'CONVÊNIO', comTipo = true, comPrev = true) => {
      pagina.drawRectangle({ x: M, y: y - 9, width: W - 2 * M, height: 26, color: CLARO });
      texto(primeiro, CENTRO ? 104 : xConv, y, { f: negrito, tam: 7.5, c: CINZA, alinhar: CENTRO ? 'centro' : 'esq' });
      if (comTipo) texto('TIPO DO LOTE', CENTRO ? 197 : xTipo, y, { f: negrito, tam: 7.5, c: CINZA, alinhar: CENTRO ? 'centro' : 'esq' });
      COLS.forEach(c => texto(c.rot, CENTRO ? c.cx : c.x, y, { f: negrito, tam: 7.5, c: CINZA, alinhar: CENTRO ? 'centro' : 'dir' }));
      if (comPrev) texto('SITUAÇÃO', CENTRO ? (xSit + xFim) / 2 : xSit, y, { f: negrito, tam: 7.5, c: CINZA, alinhar: CENTRO ? 'centro' : 'esq' });
      y -= 25;
    };
    const valoresLinha = (g, opc) => COLS.forEach(c => texto(c.v(g), CENTRO ? c.cx : c.x, y, { tam: 9, alinhar: CENTRO ? 'centro' : 'dir', ...opc }));
    // corta o texto para caber até a largura (nomes longos de médico/convênio)
    const caber = (s, f, tam, w) => { s = String(s); if (larg(s, f, tam) <= w) return s; while (s.length > 1 && larg(s + '…', f, tam) > w) s = s.slice(0, -1); return s + '…'; };
    // situação: uma linha; se não couber (pago + aguardando), duas linhas menores
    const desenharSituacao = g => {
      const sg = situacaoGrupo(g.convenio, g), corSit = sg.classe === 'pago' ? VERDE : sg.classe === 'vermelho' ? cor('#B3261E') : TINTA;
      const umaLinha = sg.partes.join(' · ');
      if (CENTRO){ texto(caber(umaLinha, fonte, 8, xFim - xSit), (xSit + xFim) / 2, y, { tam: 8, c: corSit, alinhar: 'centro' }); return; }
      if (larg(umaLinha, fonte, 8.5) <= xFim - xSit){
        if (sg.partes.length > 1){
          const p0 = sg.partes[0] + ' · ';
          texto(p0, xSit, y, { tam: 8.5, c: VERDE });
          texto(sg.partes.slice(1).join(' · '), xSit + larg(p0, fonte, 8.5), y, { tam: 8.5 });
        } else texto(umaLinha, xSit, y, { tam: 8.5, c: corSit });
      } else if (sg.partes.length > 1){
        texto(caber(sg.partes[0] + ' ·', fonte, 7.5, xFim - xSit), xSit, y + 4, { tam: 7.5, c: VERDE });
        texto(caber(sg.partes[1], fonte, 7.5, xFim - xSit), xSit, y - 4.5, { tam: 7.5 });
      } else texto(caber(umaLinha, fonte, 7.5, xFim - xSit), xSit, y, { tam: 7.5, c: corSit });
    };
    const desenharBloco = (r, titulo) => {
      if (titulo){   // blocosPF (Willian 16/12): título do bloco
        espaco(22 + 34 + 19 * 3);
        pagina.drawRectangle({ x: M, y: y - 16, width: W - 2 * M, height: 22, color: CLARO });
        pagina.drawRectangle({ x: M, y: y - 16, width: 4, height: 22, color: AZUL });
        texto(String(titulo).toUpperCase(), M + 12, y - 9, { f: negrito, tam: 11 });
        y -= 40;
      }
    if (!r.grupos.length){ texto('Nada faturado nesta competência.', M, y, { c: CINZA }); y -= 24; }
    else {
      cabecalhoTabela();
      let convAtual = null;
      for (const l of linhasResumo(r)){
        if (y - 18 < 70){ novaPagina(false); cabecalhoTabela(); convAtual = null; }
        const g = l.g;
        if (l.tipo === 'sub'){
          pagina.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 18, color: FINA });
          texto('Subtotal', xTipo, y, { f: negrito, tam: 9 });
          valoresLinha(g, { f: negrito });
        } else {
          if (l.primeira || g.convenio !== convAtual) { const tc = larg(g.convenio, negrito, 9) <= xTipo - xConv - 6 ? 9 : 8; texto(caber(g.convenio, negrito, tc, xTipo - xConv - 4), CENTRO ? 104 : xConv, y, { f: negrito, tam: tc, alinhar: CENTRO ? 'centro' : 'esq' }); }
          texto(caber(tipoNome(g.tipo), fonte, 9, COLS[0].x - xTipo - 30), CENTRO ? 197 : xTipo, y, { tam: 9, alinhar: CENTRO ? 'centro' : 'esq' });
          valoresLinha(g);
          desenharSituacao(g);
          if (false){
          const sg = situacaoGrupo(g.convenio, g), corSit = sg.classe === 'pago' ? VERDE : sg.classe === 'vermelho' ? cor('#B3261E') : TINTA;
          const umaLinha = sg.partes.join(' · ');
          if (larg(umaLinha, fonte, 8.5) <= xFim - xSit){
            if (sg.partes.length > 1){  // parte paga em verde, o resto normal
              const p0 = sg.partes[0] + ' · ';
              texto(p0, xSit, y, { tam: 8.5, c: VERDE });
              texto(sg.partes.slice(1).join(' · '), xSit + larg(p0, fonte, 8.5), y, { tam: 8.5 });
            } else texto(umaLinha, xSit, y, { tam: 8.5, c: corSit });
          }
          else if (sg.partes.length > 1){
            texto(caber(sg.partes[0] + ' ·', fonte, 7.5, xFim - xSit), xSit, y + 4, { tam: 7.5, c: VERDE });
            texto(caber(sg.partes[1], fonte, 7.5, xFim - xSit), xSit, y - 4.5, { tam: 7.5 });
          } else texto(caber(umaLinha, fonte, 7.5, xFim - xSit), xSit, y, { tam: 7.5, c: corSit });
          }
        }
        convAtual = g.convenio;
        y -= 6; pagina.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: LINHA }); y -= 13;
      }
    }
    y -= 10;  // respiro entre a última linha e a faixa do total
    espaco(40);
    const total = totalResumo(r);
    const BRANCO = rgb(1, 1, 1);
    pagina.drawRectangle({ x: M, y: y - 11, width: W - 2 * M, height: 30, color: TINTA });
    texto('TOTAL', M + 14, y, { f: negrito, tam: 10.5, c: BRANCO });
    COLS.forEach(c => texto(c.v(total), CENTRO ? c.cx : c.x, y, { f: negrito, tam: 9.5, c: BRANCO, alinhar: CENTRO ? 'centro' : 'dir' }));
    y -= 44;
    if (r.por_medico && r.por_medico.length > 1){
      // Willian 22/12/2026: 1ª página só o geral; a 2ª página traz cada médico separado por convênio e tipo, com o total dele.
      novaPagina(false);
      pagina.drawRectangle({ x: M, y: y - 16, width: W - 2 * M, height: 22, color: CLARO });
      pagina.drawRectangle({ x: M, y: y - 16, width: 4, height: 22, color: AZUL });
      texto('POR MÉDICO E CONVÊNIO', M + 12, y - 9, { f: negrito, tam: 11 });
      y -= 40;
      const pmc = r.por_medico_conv || [];
      for (const gm of r.por_medico){
        const linhasM = pmc.filter(x => (x.medico || '') === (gm.medico || ''));
        espaco(20 + 34 + 19 * (linhasM.length + 1));
        texto(caber(gm.medico || 'Sem executante informado', negrito, 10.5, W - 2 * M), M + 2, y, { f: negrito, tam: 10.5, c: AZUL });
        y -= 26;
        cabecalhoTabela('CONVÊNIO', true, true);
        let convM = null;
        for (const g of linhasM){
          if (y - 18 < 70){ novaPagina(false); cabecalhoTabela('CONVÊNIO', true, true); convM = null; }
          if (g.convenio !== convM){ const tc = larg(g.convenio, negrito, 9) <= xTipo - xConv - 6 ? 9 : 8; texto(caber(g.convenio, negrito, tc, xTipo - xConv - 4), CENTRO ? 104 : xConv, y, { f: negrito, tam: tc, alinhar: CENTRO ? 'centro' : 'esq' }); }
          texto(caber(tipoNome(g.tipo), fonte, 9, COLS[0].x - xTipo - 30), CENTRO ? 197 : xTipo, y, { tam: 9, alinhar: CENTRO ? 'centro' : 'esq' });
          valoresLinha(g);
          desenharSituacao(g);
          convM = g.convenio;
          y -= 6; pagina.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: LINHA }); y -= 13;
        }
        pagina.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 18, color: FINA });
        texto('Total do médico', xTipo, y, { f: negrito, tam: 9 });
        valoresLinha(gm, { f: negrito });
        y -= 30;
      }
    }
    };
    for (const bl of (blocosResumo(r) || [{ titulo: null, r }])) desenharBloco(bl.r, bl.titulo);
    }
    espaco(30);
    // nota em até duas linhas
    const semNota = !!(r.resumo_opcoes && r.resumo_opcoes.sem_nota);   // Willian 30/12 (NILBERTO): sem o rodapé explicativo
    const palavras = semNota ? [] : (r.procedimentos ? NOTA_PROC : NOTA_RESUMO).split(' '); let lin = '';
    for (const w of palavras){
      if (larg(lin + ' ' + w, fonte, 7.5) > W - 2 * M - 10){ texto(lin, M, y, { tam: 7.5, c: CINZA }); y -= 10; lin = w; }
      else lin = lin ? lin + ' ' + w : w;
    }
    if (lin) texto(lin, M, y, { tam: 7.5, c: CINZA });

    // CLINICAR (Gustavo 11/12, iPhone): uma folha só em qualquer aparelho. O rodapé vai uma vez, logo abaixo da nota; a
    // página alta é cortada na altura do conteúdo e, se passar de uma A4, reduzida (proporção mantida, centralizada).
    if (r.procedimentos && doc.getPageCount() === 1){
      y -= 26;
      texto(RODAPE_EMPRESA, W / 2, y, { tam: 7.5, c: CINZA, alinhar: 'centro' });
      texto(`gerado em ${CF().quandoBR(new Date(r.gerado_em))}`, W / 2, y - 11, { tam: 7, c: CINZA, alinhar: 'centro' });
      const base = Math.max(0, y - 11 - 24), altura = H - base;
      const pg = doc.getPage(0);
      pg.translateContent(0, -base);                       // conteúdo de [base, H] vai para [0, altura]
      if (altura > A4){
        const s = A4 / altura;
        pg.scaleContent(s, s);
        pg.translateContent((W - W * s) / 2, 0);
      } else pg.translateContent(0, A4 - altura);        // folha curta: fica no alto da A4
      pg.setSize(W, A4);
    }
    // Capas: os PDFs dos protocolos da competência, um atrás do outro (só quando pedido), cada um com a lista de pacientes.
    const falhas = [];
    let pacientes = {};
    if (protocolos.length){ aviso('Buscando os pacientes dos protocolos…'); try { pacientes = await buscarPacientes(protocolos.map(d => d.id), protocolos[0].prestador_id); } catch (e){ console.error(e); } }
    for (let i = 0; i < protocolos.length; i++){
      const d = protocolos[i];
      aviso(`Anexando capa ${i + 1} de ${protocolos.length}…`);
      try {
        const resp = await fetch(`/api/documentos?id=${d.id}`, { credentials: 'same-origin' });
        if (!resp.ok) throw new Error(String(resp.status));
        const pdf = await PDFDocument.load(await resp.arrayBuffer(), { ignoreEncryption: true });
        const paginas = await doc.copyPages(pdf, pdf.getPageIndices());
        paginas.forEach(p => doc.addPage(p));
      } catch (e){ console.error('protocolo', d.id, e); falhas.push(d.numero); }
      try { await pdfListagem(doc, d, (pacientes || {})[d.id] || [], r.prestador.nome); }   // Willian 22/12: capa + pacientes
      catch (e){ console.error('pacientes', d.id, e); }
    }
    // Seção "Cirurgias do mês" (Willian 30/12/2026, piloto NILBERTO): SEMPRE NO FINAL do PDF com capas, depois de todos os protocolos e listagens (Willian 30/12).
    // Bloco 1 = cirurgias (com subtotal); bloco 2 = "Repasses" (situação REPASSE) com o subtotal do repasse.
    if (r._comCapas && !r.procedimentos && r.cirurgias_mes && r.cirurgias_mes.length){  // Willian 30/12: so no 'gerar com capas'
      const todas = r.cirurgias_mes;
      novaPagina(false);
      const faixa = titulo => {
        espaco(22 + 34 + 19 * 3);
        pagina.drawRectangle({ x: M, y: y - 16, width: W - 2 * M, height: 22, color: CLARO });
        pagina.drawRectangle({ x: M, y: y - 16, width: 4, height: 22, color: AZUL });
        texto(titulo, M + 12, y - 9, { f: negrito, tam: 11 });
        y -= 40;
      };
      const cx = { data: M + 6, hosp: 90, pac: 146, conv: 232, cod: 284, proc: 322, func: 408, sit: 450, st: 518, fat: 712, rec: 766, rep: 803 };  // Willian 30/12: procedimento menor, status maior
      const fins = { data: cx.hosp, hosp: cx.pac, pac: cx.conv, conv: cx.cod, cod: cx.proc, proc: cx.func, func: cx.sit, sit: cx.st, st: cx.fat - 62 };
      const ctr = k => (cx[k] + fins[k]) / 2;
      const numC = (v, k, o = {}) => texto(v, CENTRO ? cx[k] - 28 : cx[k], y, { tam: 7, alinhar: CENTRO ? 'centro' : 'dir', ...o });
      const cabC = () => {
        pagina.drawRectangle({ x: M, y: y - 9, width: W - 2 * M, height: 26, color: CLARO });
        [['DATA', 'data'], ['HOSPITAL', 'hosp'], ['PACIENTE', 'pac'], ['CONVÊNIO', 'conv'], ['CÓDIGO', 'cod'], ['PROCEDIMENTO', 'proc'], ['FUNÇÃO', 'func'], ['SITUAÇÃO', 'sit'], ['STATUS / MOTIVO', 'st']]
          .forEach(([rot, k]) => texto(rot, CENTRO ? ctr(k) : cx[k], y, { f: negrito, tam: 6.5, c: CINZA, alinhar: CENTRO ? 'centro' : 'esq' }));
        [['FATURADO', 'fat'], ['RECEBIDO', 'rec'], ['REPASSE', 'rep']].forEach(([rot, k]) => texto(rot, CENTRO ? cx[k] - 28 : cx[k], y, { f: negrito, tam: 6.5, c: CINZA, alinhar: CENTRO ? 'centro' : 'dir' }));
        y -= 25;
      };
      const bloco = (ls, ehRepasse) => {
        if (!ls.length) return;
        cabC();
        ls.forEach((l, i) => {
          const nova = i === 0 || ls[i - 1].cirurgia_id !== l.cirurgia_id;
          // Willian 30/12: paciente, procedimento e status em várias linhas (informação completa, sem cortar)
          const quebra = (s, f, w) => { const out = []; let ln = ''; for (const p of String(s || '').split(/\s+/).filter(Boolean)){ const tt = ln ? ln + ' ' + p : p; if (larg(tt, f, 7) > w && ln){ out.push(ln); ln = p; } else ln = tt; } if (ln) out.push(ln); return out.length ? out : ['']; };
          const lPac = nova ? quebra(l.paciente, negrito, cx.conv - cx.pac - 4) : [''];
          const lProc = quebra(l.procedimento, fonte, cx.func - cx.proc - 4);
          const lSt = quebra(statusCirTxt(l).join(' · '), fonte, cx.fat - 62 - cx.st - 4);
          const lHosp = nova ? quebra(hospCurto(l.hospital), fonte, cx.pac - cx.hosp - 4) : [''];
          const lConv = nova ? quebra(nomeConvCir(l.convenio), fonte, cx.cod - cx.conv - 4) : [''];
          const lSit = quebra(sitCirTxt(l), negrito, cx.st - cx.sit - 4);
          const nl = Math.max(lPac.length, lProc.length, lSt.length, lHosp.length, lConv.length, lSit.length);
          if (y - 8.5 * nl - 8 < 70){ novaPagina(false); cabC(); }
          const multi = (ls2, k, o = {}) => ls2.forEach((s, j) => texto(s, CENTRO ? ctr2(k) : cx[k], y - j * 8.5, { tam: 7, alinhar: CENTRO ? 'centro' : 'esq', ...o }));
          const ctr2 = k => k === 'st' ? (cx.st + cx.fat - 62) / 2 : ctr(k);
          const T = (s, k, prox, o = {}) => texto(caberP(s, o.f || fonte, 7, prox - cx[k] - 4), CENTRO ? ctr(k) : cx[k], y, { tam: 7, alinhar: CENTRO ? 'centro' : 'esq', ...o });
          if (nova){
            T(dataBR(l.data), 'data', cx.hosp); multi(lHosp, 'hosp'); multi(lPac, 'pac', { f: negrito });
            multi(lConv, 'conv'); T(l.funcao || '', 'func', cx.sit);
          }
          T(l.codigo || '—', 'cod', cx.proc); multi(lProc, 'proc');
          const cs = { 'FATURADO': VERDE, 'RECEBIDO': VERDE, 'SEM DIREITO AO AUXÍLIO': cor('#B3261E'), 'PENDENTE DE FATURAMENTO': cor('#9A4D0C') }[l.situacao] || TINTA;
          multi(lSit, 'sit', { c: cs, f: negrito });
          multi(lSt, 'st');
          if (l.faturado >= 0.005) numC(dinheiro(l.faturado), 'fat');
          if (l.recebido >= 0.005) numC(dinheiro(l.recebido), 'rec');
          if (l.situacao === 'REPASSE' && l.repasse_valor !== null && l.repasse_valor !== undefined) numC(dinheiro(l.repasse_valor), 'rep');
          y -= 8.5 * (nl - 1);
          y -= 5; pagina.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: LINHA }); y -= 10;
        });
        espaco(30);
        const t = somaCirR(ls);
        pagina.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 18, color: FINA });
        texto(ehRepasse ? 'Subtotal do repasse' : 'Subtotal', cx.proc, y, { f: negrito, tam: 8.5 });
        if (ehRepasse) numC(dinheiro(t.rep), 'rep', { f: negrito, tam: 8.5 });
        else { numC(dinheiro(t.fat), 'fat', { f: negrito, tam: 8.5 }); numC(dinheiro(t.rec), 'rec', { f: negrito, tam: 8.5 }); }
        y -= 34;
      };
      faixa('CIRURGIAS DO MÊS');
      bloco(todas.filter(l => l.situacao !== 'REPASSE'), false);
      const repL = todas.filter(l => l.situacao === 'REPASSE');
      if (repL.length){ faixa('REPASSES'); bloco(repL, true); }
    }
    aviso('Salvando…');
    return { bytes: await doc.save(), paginas: doc.getPageCount(), falhas };
  }

  // ================================================================ LOTES BRADESCO (aba exclusiva da PATHOLOGY)
  // Willian 24/11/2026: listagem dos lotes do Bradesco (Saúde e Operadora) do ano, lote a lote,
  // com cara de planilha (modelo que a Dra. recebeu): cada pagamento picado numa linha embaixo
  // do lote, glosa, aguardando, recurso (em análise, acatado, recebido com data, negado),
  // situação e observação. Números de /api/prestador?acao=lotes (api/_lotes.js).
  // Em lote de recurso a diferença é "Recurso negado", nunca glosa (regra da casa).
  const LT = { dados: null, ano: '', conv: '', mes: '', sit: '', cartao: '', prestadorId: null };
  // Willian 26/11/2026: os cartões filtram a lista (mesmos campos dos totais, para bater com o cartão).
  // A aba mostra o lote inteiro (as guias não vêm uma a uma), então o filtro é por lote.
  const CARTOES_LOTE = { recebido: 'Recebido', glosa: 'Glosa', aguardando: 'Aguardando pagamento', recurso_recebido: 'Recurso recebido', recurso_negado: 'Recurso negado' };
  const convCurto = c => /OPERADORA/i.test(c) ? 'Bradesco Operadora' : 'Bradesco Saúde';
  const SITUACOES_LOTE = [['', 'Todas'], ['aguardando', 'Aguardando pagamento'], ['finalizado', 'Finalizado'], ['com_recurso', 'Com recurso'], ['com_glosa', 'Com glosa ou recurso negado']];
  const COLUNAS_LOTE = [  // [chave, título, tipo]
    ['convenio', 'Convênio'], ['data_envio', 'Data envio', 'data'], ['lote', 'Protocolo'], ['faturado', 'Faturado', 'v'],
    ['recebido', 'Recebido', 'v'], ['data_pag', 'Data pagamento', 'data'], ['glosa', 'Glosa', 'v'], ['aguardando', 'Aguardando pagamento', 'v'],
    ['em_analise', 'Recurso em análise', 'v'], ['acatado', 'Acatado', 'v'], ['recurso_recebido', 'Recurso recebido', 'v'], ['data_rec', 'Data pagamento recurso', 'data'],
    ['recurso_negado', 'Recurso negado', 'v'], ['situacao', 'Situação'], ['obs', 'Observação'],
  ];
  const CAMPOS_SOMA = ['faturado', 'recebido', 'glosa', 'aguardando', 'recursado', 'em_analise', 'acatado', 'recurso_recebido', 'recurso_a_receber', 'recurso_negado'];

  function lotesFiltrados(){
    return LT.dados.lotes.filter(l => (!LT.conv || l.convenio === LT.conv)
      && (!LT.mes || (l.data_envio || '').slice(0, 7) === LT.mes)
      && (!LT.sit || (LT.sit === 'aguardando' ? (l.classe === 'aguardando' || l.classe === 'chamado') : LT.sit === 'finalizado' ? l.classe === 'finalizado'
        : LT.sit === 'com_recurso' ? l.recursado >= 0.01 : (l.glosa >= 0.01 || l.recurso_negado >= 0.01))));
  }
  function somaLotes(lotes){
    const t = { lotes: lotes.length, guias: 0 };
    CAMPOS_SOMA.forEach(c => { t[c] = 0; });
    lotes.forEach(l => { t.guias += l.guias; CAMPOS_SOMA.forEach(c => { t[c] += l[c] || 0; }); });
    CAMPOS_SOMA.forEach(c => { t[c] = Math.round(t[c] * 100) / 100; });
    return t;
  }
  // Linhas da planilha de um lote: a 1ª com o lote; as outras só com os pagamentos picados.
  function linhasDoLote(l){
    const n = Math.max(1, l.pagamentos.length, l.recurso_pagamentos.length);
    const out = [];
    for (let i = 0; i < n; i++){
      const p = l.pagamentos[i], r = l.recurso_pagamentos[i];
      out.push(i === 0 ? {
        primeira: true, lote: l, convenio: convCurto(l.convenio), data_envio: l.data_envio, lote_num: l.lote, faturado: l.faturado,
        recebido: p ? p.valor : 0, data_pag: p ? p.data : null, glosa: l.glosa, aguardando: l.aguardando,
        em_analise: l.em_analise, acatado: l.acatado, recurso_recebido: r ? r.valor : null, data_rec: r ? r.data : null,
        recurso_negado: l.recurso_negado, situacao: l.situacao, obs: l.obs,
      } : { primeira: false, lote: l, recebido: p ? p.valor : null, data_pag: p ? p.data : null, recurso_recebido: r ? r.valor : null, data_rec: r ? r.data : null });
    }
    return out;
  }
  const filtroTexto = () => [LT.conv ? convCurto(LT.conv) : 'Bradesco Saúde e Operadora', LT.mes ? `enviados em ${compBR(LT.mes)}` : '',
    LT.sit ? SITUACOES_LOTE.find(s => s[0] === LT.sit)[1].toLowerCase() : ''].filter(Boolean).join(' · ');

  // alvo = onde desenhar (aba do prestador ou a tela da equipe por cima); prestadorId só para a equipe.
  async function telaLotes(alvo, prestadorId = null){
    LT.prestadorId = prestadorId;
    const outro = LT.dados && prestadorId && LT.dados.prestador.id !== prestadorId;
    if (!LT.dados || outro || (LT.ano && LT.dados.ano !== LT.ano)){
      alvo.innerHTML = `<div class="carregando">Carregando…</div>`;
      try {
        LT.dados = await CF().api(`/api/prestador?acao=lotes${LT.ano ? `&ano=${LT.ano}` : ''}${prestadorId ? `&prestador=${prestadorId}` : ''}`);
        LT.ano = LT.dados.ano;
      } catch (e){ alvo.innerHTML = `<div class="vazio"><strong>Não deu para carregar</strong>${h(e.message)}</div>`; return; }
    }
    desenharLotes(alvo);
  }

  function desenharLotes(alvo){
    const d = LT.dados;
    const meses = Array.from(new Set(d.lotes.map(l => (l.data_envio || '').slice(0, 7)).filter(Boolean))).sort();
    const convs = Array.from(new Set(d.lotes.map(l => l.convenio))).sort();
    if (LT.mes && !meses.includes(LT.mes)) LT.mes = '';
    if (LT.cartao && !CARTOES_LOTE[LT.cartao]) LT.cartao = '';
    // base = filtros de cima (cartões e Excel/PDF); lotes = base com o filtro do cartão (tabela e total)
    const base = lotesFiltrados(), tc = somaLotes(base);
    const lotes = LT.cartao ? base.filter(l => (l[LT.cartao] || 0) >= 0.01) : base, t = somaLotes(lotes);
    const atualizado = d.atualizado_em ? `Atualizado em ${h(CF().quandoBR(d.atualizado_em))}.` : '';
    const dt = iso => iso ? dataBR(iso) : '';
    const celula = (row, [k, , tipo]) => {
      if (k === 'lote') return row.primeira ? `<td class="mono lote-num">${h(row.lote_num || '—')}</td>` : '<td></td>';
      const val = row[k];
      if (tipo === 'v'){
        if (val === null || val === undefined) return '<td></td>';
        const n = Number(val) || 0;
        const classe = (k === 'recebido' || k === 'recurso_recebido') && n >= 0.005 ? ' pos' : (k === 'glosa' || k === 'recurso_negado') && n >= 0.005 ? ' neg' : '';
        const mostra = n >= 0.005 || (row.primeira && (k === 'recebido' || k === 'faturado'));
        return `<td class="n${classe}">${mostra ? dinheiro(n) : ''}</td>`;
      }
      if (tipo === 'data') return `<td class="d">${dt(val)}</td>`;
      if (k === 'situacao') return row.primeira ? `<td><span class="sit-lote ${row.lote.classe}">${h(val)}</span></td>` : '<td></td>';
      if (k === 'obs') return `<td class="obs" title="${row.primeira ? h(val || '') : ''}">${row.primeira ? h(val || '') : ''}</td>`;
      return `<td class="${k === 'convenio' ? 'conv' : ''}">${row.primeira ? h(val || '') : ''}</td>`;
    };
    const linhaTotal = classe => `<tr class="total ${classe}">
        <td colspan="3">Total · ${t.lotes} lote${t.lotes === 1 ? '' : 's'}</td><td class="n">${dinheiro(t.faturado)}</td><td class="n">${dinheiro(t.recebido)}</td><td></td>
        <td class="n">${dinheiro(t.glosa)}</td><td class="n">${dinheiro(t.aguardando)}</td><td class="n">${dinheiro(t.em_analise)}</td><td class="n">${dinheiro(t.acatado)}</td>
        <td class="n">${dinheiro(t.recurso_recebido)}</td><td></td><td class="n">${dinheiro(t.recurso_negado)}</td><td colspan="2"></td></tr>`;
    const pags = l => l.pagamentos.map(p => `<li><span>${p.data ? dataBR(p.data) : 'sem data'}</span><b>${dinheiro(p.valor)}</b></li>`).join('')
      + l.recurso_pagamentos.map(p => `<li class="rec"><span>${p.data ? dataBR(p.data) : 'sem data'} · recurso</span><b>${dinheiro(p.valor)}</b></li>`).join('');
    // cartão clicável: filtra os lotes; clicar no ativo (ou em Faturado) volta a todos
    const cartaoLote = (k, ...a) => cartao(...a).replace('<div class="cartao ', `<div role="button" tabindex="0" data-lt-cartao="${k}" title="${k ? 'Clique para ver só esses lotes' : 'Clique para ver todos os lotes'}" aria-pressed="${k && LT.cartao === k ? 'true' : 'false'}" class="cartao clicavel ${k && LT.cartao === k ? 'ativo ' : ''}`);
    const valorMobile = (rot, v, classe = '') => v >= 0.005 ? `<div><dt>${rot}</dt><dd class="${classe}">${dinheiro(v)}</dd></div>` : '';
    alvo.innerHTML = `
      ${cabecalho(`Lotes Bradesco ${d.ano}`, `Cada lote enviado ao Bradesco Saúde e ao Bradesco Operadora: cada pagamento com a data, glosa, recurso e o que falta receber. ${atualizado}`, `
      <div class="filtros-portal lotes-filtros">
        ${d.anos.length > 1 ? `<label class="campo"><span>Ano</span><select id="lt-ano">${d.anos.map(a => `<option ${a === d.ano ? 'selected' : ''}>${a}</option>`).join('')}</select></label>` : ''}
        <label class="campo"><span>Convênio</span><select id="lt-conv"><option value="">Saúde e Operadora</option>${convs.map(c => `<option value="${h(c)}" ${c === LT.conv ? 'selected' : ''}>${h(convCurto(c))}</option>`).join('')}</select></label>
        <label class="campo"><span>Mês de envio</span><select id="lt-mes"><option value="">Todos</option>${meses.map(m => `<option value="${m}" ${m === LT.mes ? 'selected' : ''}>${h(CF().MESES[Number(m.slice(5, 7)) - 1])}</option>`).join('')}</select></label>
        <label class="campo"><span>Situação</span><select id="lt-sit">${SITUACOES_LOTE.map(([k, n]) => `<option value="${k}" ${k === LT.sit ? 'selected' : ''}>${h(n)}</option>`).join('')}</select></label>
        <button type="button" class="botao secundario" id="lt-excel" ${base.length ? '' : 'disabled'}>Baixar Excel</button>
        <button type="button" class="botao primario" id="lt-pdf" ${base.length ? '' : 'disabled'}>Baixar PDF</button>
      </div>`)}
      <p class="resumo-status" id="lt-status" aria-live="polite"></p>
      <div class="cartoes lotes-cartoes">
        ${cartaoLote('', 'Faturado', dinheiro(tc.faturado), `${tc.lotes} lote${tc.lotes === 1 ? '' : 's'} · ${tc.guias} guias`, 'faturado')}
        ${cartaoLote('recebido', 'Recebido', dinheiro(tc.recebido), tc.faturado ? `${pct(tc.recebido / tc.faturado * 100)} do faturado` : '', 'recebido')}
        ${cartaoLote('glosa', 'Glosa', dinheiro(tc.glosa), tc.faturado ? `${pct(tc.glosa / tc.faturado * 100)} do faturado` : '', 'glosado')}
        ${cartaoLote('aguardando', 'Aguardando pagamento', dinheiro(tc.aguardando), '', 'areceber')}
        ${cartaoLote('recurso_recebido', 'Recurso recebido', dinheiro(tc.recurso_recebido), tc.recursado >= 0.01 ? `de ${dinheiro(tc.recursado)} recursados` : 'nenhum recurso', 'recurso-rec')}
        ${cartaoLote('recurso_negado', 'Recurso negado', dinheiro(tc.recurso_negado), tc.em_analise >= 0.01 ? `${dinheiro(tc.em_analise)} em análise` : 'nada em análise', 'recurso-neg')}
      </div>
      ${LT.cartao ? `<p class="lotes-filtro-cartao nao-imprimir">Mostrando: <b>${h(CARTOES_LOTE[LT.cartao])}</b> · ${t.lotes} lote${t.lotes === 1 ? '' : 's'} · <button type="button" class="link" id="lt-limpar-cartao">limpar filtro</button></p>` : ''}
      ${lotes.length ? `
      <section class="painel planilha-lotes">
        <div class="planilha-rolagem">
        <table class="planilha">
          <thead><tr>${COLUNAS_LOTE.map(([k, n, tipo]) => `<th class="${tipo === 'v' ? 'n' : ''} c-${k}">${h(n)}</th>`).join('')}</tr>${linhaTotal('cima')}</thead>
          ${lotes.map((l, i) => `<tbody class="lote${i % 2 ? ' par' : ''}">${linhasDoLote(l).map(row => `<tr class="${row.primeira ? 'cab' : 'picado'}">${COLUNAS_LOTE.map(c => celula(row, c)).join('')}</tr>`).join('')}</tbody>`).join('')}
          <tfoot>${linhaTotal('')}</tfoot>
        </table>
        </div>
      </section>
      <ul class="lotes-mobile">
        ${lotes.map(l => `
          <li class="lote-cartao">
            <div class="lc-cab"><div><strong class="mono">${h(l.lote || '—')}</strong><small>${h(convCurto(l.convenio))} · enviado em ${dt(l.data_envio)}</small></div><span class="sit-lote ${l.classe}">${h(l.situacao)}</span></div>
            <dl class="lc-valores">
              <div><dt>Faturado</dt><dd>${dinheiro(l.faturado)}</dd></div>
              <div><dt>Recebido</dt><dd class="pos">${dinheiro(l.recebido)}</dd></div>
              ${valorMobile('Glosa', l.glosa, 'neg')}${valorMobile('Aguardando', l.aguardando)}${valorMobile('Recurso em análise', l.em_analise)}
              ${valorMobile('Acatado', l.acatado)}${valorMobile('Recurso recebido', l.recurso_recebido, 'pos')}${valorMobile('Recurso negado', l.recurso_negado, 'neg')}
            </dl>
            ${l.pagamentos.length || l.recurso_pagamentos.length ? `<ul class="lc-pags">${pags(l)}</ul>` : ''}
            ${l.obs ? `<p class="lc-obs">${h(l.obs)}</p>` : ''}
          </li>`).join('')}
        <li class="lote-cartao total"><div class="lc-cab"><strong>Total · ${t.lotes} lote${t.lotes === 1 ? '' : 's'}</strong></div>
          <dl class="lc-valores">
            <div><dt>Faturado</dt><dd>${dinheiro(t.faturado)}</dd></div><div><dt>Recebido</dt><dd>${dinheiro(t.recebido)}</dd></div>
            <div><dt>Glosa</dt><dd>${dinheiro(t.glosa)}</dd></div><div><dt>Aguardando</dt><dd>${dinheiro(t.aguardando)}</dd></div>
            <div><dt>Recurso recebido</dt><dd>${dinheiro(t.recurso_recebido)}</dd></div><div><dt>Recurso negado</dt><dd>${dinheiro(t.recurso_negado)}</dd></div>
          </dl></li>
      </ul>` : `<div class="painel vazio"><strong>Nenhum lote</strong>Nada com esses filtros.</div>`}`;
    const ano = $('#lt-ano', alvo);
    if (ano) ano.onchange = ev => { LT.ano = ev.target.value; telaLotes(alvo, LT.prestadorId); };
    $('#lt-conv', alvo).onchange = ev => { LT.conv = ev.target.value; desenharLotes(alvo); };
    $('#lt-mes', alvo).onchange = ev => { LT.mes = ev.target.value; desenharLotes(alvo); };
    $('#lt-sit', alvo).onchange = ev => { LT.sit = ev.target.value; desenharLotes(alvo); };
    alvo.querySelectorAll('[data-lt-cartao]').forEach(c => {
      const ir = () => { const k = c.dataset.ltCartao; LT.cartao = k && LT.cartao !== k ? k : ''; desenharLotes(alvo); };
      c.onclick = ir;
      c.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); ir(); } };
    });
    const limpar = $('#lt-limpar-cartao', alvo);
    if (limpar) limpar.onclick = () => { LT.cartao = ''; desenharLotes(alvo); };
    const st = $('#lt-status', alvo);
    $('#lt-excel', alvo).onclick = () => {
      try { const nome = nomeArquivoLotes('xlsx'); baixarArquivo(excelLotes(base, tc), nome, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); st.textContent = `Pronto: ${nome}`; }
      catch (e){ console.error(e); CF().aviso('Não deu para gerar o Excel.', true); }
    };
    $('#lt-pdf', alvo).onclick = async ev => {
      const b = ev.currentTarget; b.disabled = true;
      try { st.textContent = 'Preparando o PDF…'; const nome = nomeArquivoLotes('pdf'); baixarArquivo(await pdfLotes(base, tc), nome, 'application/pdf'); st.textContent = `Pronto: ${nome}`; }
      catch (e){ console.error(e); st.textContent = ''; CF().aviso(e.message || 'Não deu para gerar o PDF.', true); }
      finally { b.disabled = false; }
    };
  }

  const nomeArquivoLotes = ext => `LOTES BRADESCO ${LT.dados.ano} - ${LT.dados.prestador.nome}${LT.conv ? ' - ' + convCurto(LT.conv).toUpperCase() : ''}${LT.mes ? ' - ENVIO ' + compBR(LT.mes).replace('/', '-') : ''} - ${CF().hojeISO().split('-').reverse().join('-')}.${ext}`;
  function baixarArquivo(bytes, nome, tipo){
    const url = URL.createObjectURL(new Blob([bytes], { type: tipo }));
    const a = document.createElement('a');
    a.href = url; a.download = nome;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }

  // Equipe: a mesma aba numa tela por cima (botão "Lotes Bradesco" do prestador).
  async function abrirLotes(prestadorId){
    const tela = $('#resumo');
    tela.hidden = false;
    document.body.classList.add('com-resumo');
    tela.innerHTML = `
      <div class="resumo-barra nao-imprimir lotes-barra"><strong>Lotes Bradesco</strong><div class="resumo-botoes"><button type="button" class="botao fantasma" id="lt-fechar">Fechar</button></div></div>
      <div class="portal lotes-equipe" id="lotes-equipe"></div>`;
    $('#lt-fechar').onclick = fecharResumo;
    if (LT.dados && LT.dados.prestador.id !== prestadorId){ LT.dados = null; LT.ano = ''; LT.conv = ''; LT.mes = ''; LT.sit = ''; LT.cartao = ''; }
    await telaLotes($('#lotes-equipe'), prestadorId);
    tela.scrollTop = 0;
  }

  // ================================================================ ABA RECURSOS
  // Gustavo 26/11/2026 (reunião com a INTEGRADA INFANTIL), para todos os prestadores: recursos de glosa
  // realizados com a data do envio, recebidos (pagos), negados, glosas acatadas e glosas em análise para
  // recurso (STATUS "ATENÇÃO"). Números de /api/prestador?acao=recursos (api/_lotes.js). Cada recurso
  // aparece fechado (totais) e abre ao clicar, mostrando as guias.
  const RC = { dados: null, conv: '', sit: '', ver: 'recursos', cartao: '', prestadorId: null, abertos: new Set() };
  // Opção cartoesRecursoClicaveis (Integrada — Gustavo 27/11): cartões filtram a lista, no padrão dos cartões da
  // aba Lotes Bradesco (Willian 26/11): clicar filtra, clicar de novo (ou em Recursado) limpa, ativo destacado.
  const CARTOES_RECURSO = { recebido: ['recursos', 'Recurso recebido'], negado: ['recursos', 'Recurso negado'], em_analise: ['recursos', 'Recurso em análise'],
    analise: ['analise', 'Em análise para recurso'], acatadas: ['acatadas', 'Glosas acatadas'] };
  const SITUACOES_RECURSO = [['', 'Todas'], ['analise', 'Em análise'], ['recebido', 'Recebidos'], ['negado', 'Negados'], ['a_receber', 'Acatados, aguardando pagamento']];
  const nomeConv = c => CONVENIO_NOME[c] || c;

  async function telaRecursos(alvo, prestadorId = null){
    RC.prestadorId = prestadorId;
    const outro = RC.dados && prestadorId && RC.dados.prestador.id !== prestadorId;
    const medicoMudou = RC.dados && !prestadorId && (RC.dados.medico || '') !== P.medico;
    const outroLogin = RC.dados && !prestadorId && RC.dados.prestador.id !== CF().estado.usuario.prestador_id;
    if (!RC.dados || outro || medicoMudou || outroLogin){
      alvo.innerHTML = `<div class="carregando">Carregando…</div>`;
      try {
        const qm = prestadorId ? '' : qMedico();
        RC.dados = await CF().api(`/api/prestador?acao=recursos${qm}${prestadorId ? `&prestador=${prestadorId}` : ''}`);
      } catch (e){ alvo.innerHTML = `<div class="vazio"><strong>Não deu para carregar</strong>${h(e.message)}</div>`; return; }
    }
    desenharRecursos(alvo);
  }

  function desenharRecursos(alvo){
    const d = RC.dados;
    const convs = Array.from(new Set([...d.recursos, ...d.acatadas, ...d.analise].map(x => x.convenio))).sort();
    if (RC.conv && !convs.includes(RC.conv)) RC.conv = '';
    const doConv = x => !RC.conv || x.convenio === RC.conv;
    const clicavel = !!(d.opcoes || {}).cartoesRecursoClicaveis;
    if (!clicavel || (RC.cartao && !CARTOES_RECURSO[RC.cartao])) RC.cartao = '';
    const doCartao = r => !RC.cartao || CARTOES_RECURSO[RC.cartao][0] !== 'recursos'
      || (RC.cartao === 'recebido' ? r.recebido >= 0.01 || r.a_receber >= 0.01 : r[RC.cartao] >= 0.01);
    const recursos = d.recursos.filter(r => doConv(r) && doCartao(r) && (!RC.sit || r.chave === RC.sit || (RC.sit === 'recebido' && r.chave === 'parcial')));
    const acatadas = d.acatadas.filter(doConv), analise = d.analise.filter(doConv);
    // totais do convênio escolhido (os cartões não dependem do filtro de situação)
    const t = { recursos: 0, itens: 0, recursado: 0, recebido: 0, a_receber: 0, negado: 0, em_analise: 0 };
    d.recursos.filter(doConv).forEach(r => { t.recursos++; t.itens += r.itens.length; ['recursado', 'recebido', 'a_receber', 'negado', 'em_analise'].forEach(k => { t[k] += r[k]; }); });
    const soma = xs => xs.reduce((s, x) => s + x.valor, 0);
    const atualizado = d.atualizado_em ? `Atualizado em ${h(CF().quandoBR(d.atualizado_em))}.` : '';
    const vazio = !d.recursos.length && !d.acatadas.length && !d.analise.length;
    const n = (q, um, varios) => `${q} ${q === 1 ? um : varios}`;
    const cartaoRc = (k, ...a) => !clicavel ? cartao(...a) : cartao(...a).replace('<div class="cartao ', `<div role="button" tabindex="0" data-rc-cartao="${k}" title="${k ? 'Clique para ver só esses' : 'Clique para ver todos os recursos'}" aria-pressed="${k && RC.cartao === k ? 'true' : 'false'}" class="cartao clicavel ${k && RC.cartao === k ? 'ativo ' : ''}`);
    const abas = [['recursos', `Recursos realizados (${t.recursos})`], ['analise', `Em análise para recurso (${analise.length})`], ['acatadas', `Glosas acatadas (${acatadas.length})`]];
    alvo.innerHTML = `
      ${cabecalho('Recursos de glosa', `Recursos enviados aos convênios com a data de cada envio, o que foi recebido, o que foi negado e as glosas acatadas. ${atualizado}`, vazio ? '' : `
      <div class="filtros-portal">
        <label class="campo"><span>Convênio</span><select id="rc-conv"><option value="">Todos</option>${convs.map(c => `<option value="${h(c)}" ${c === RC.conv ? 'selected' : ''}>${h(nomeConv(c))}</option>`).join('')}</select></label>
        ${RC.ver === 'recursos' ? `<label class="campo"><span>Situação</span><select id="rc-sit">${SITUACOES_RECURSO.map(([k, nm]) => `<option value="${k}" ${k === RC.sit ? 'selected' : ''}>${h(nm)}</option>`).join('')}</select></label>` : ''}
        ${RC.prestadorId ? '' : seletorMedico('rc-med')}
      </div>`)}
      ${vazio ? `<div class="painel vazio"><strong>Nenhum recurso registrado</strong>Quando a Faturas Med recorrer de uma glosa, o recurso aparece aqui com a data do envio e a resposta do convênio.</div>` : `
      <div class="cartoes lotes-cartoes recursos-cartoes">
        ${cartaoRc('', 'Recursado', dinheiro(t.recursado), `${n(t.recursos, 'recurso', 'recursos')} · ${n(t.itens, 'item', 'itens')}`, 'faturado')}
        ${cartaoRc('recebido', 'Recurso recebido', dinheiro(t.recebido), t.a_receber >= 0.01 ? `+ ${dinheiro(t.a_receber)} acatado, aguardando pagamento` : (t.recursado >= 0.01 ? `${pct(t.recebido / t.recursado * 100)} do recursado` : ''), 'recurso-rec')}
        ${cartaoRc('negado', 'Recurso negado', dinheiro(t.negado), t.recursado >= 0.01 ? `${pct(t.negado / t.recursado * 100)} do recursado` : '', 'recurso-neg')}
        ${cartaoRc('em_analise', 'Recurso em análise', dinheiro(t.em_analise), 'enviado, aguardando resposta do convênio', 'areceber')}
        ${cartaoRc('analise', 'Em análise para recurso', dinheiro(soma(analise)), `${n(analise.length, 'item glosado', 'itens glosados')} · ainda não recursado`, 'glosado')}
        ${cartaoRc('acatadas', 'Glosas acatadas', dinheiro(soma(acatadas)), `${n(acatadas.length, 'item', 'itens')} · glosa aceita, sem recurso`, 'pctglosa')}
      </div>
      <div class="pasta faturas-pasta">
        <div class="pasta-barra">
          <div class="segmento rolavel" role="group" aria-label="O que mostrar">
            ${abas.map(([k, nm]) => `<button type="button" data-rc-ver="${k}" aria-pressed="${RC.ver === k}">${h(nm)}</button>`).join('')}
          </div>
        </div>
        ${RC.cartao && CARTOES_RECURSO[RC.cartao][0] === 'recursos' ? `<p class="lotes-filtro-cartao nao-imprimir" style="padding:8px 16px 0">Mostrando: <b>${h(CARTOES_RECURSO[RC.cartao][1])}</b> · ${n(recursos.length, 'recurso', 'recursos')} · <button type="button" class="link" id="rc-limpar-cartao">limpar filtro</button></p>` : ''}
        <div id="rc-lista">${RC.ver === 'recursos' ? listaRecursos(recursos) : listaGlosas(RC.ver === 'analise' ? analise : acatadas, RC.ver)}</div>
      </div>`}`;
    if (vazio) return;
    $('#rc-conv', alvo).onchange = ev => { RC.conv = ev.target.value; desenharRecursos(alvo); };
    const sit = $('#rc-sit', alvo);
    if (sit) sit.onchange = ev => { RC.sit = ev.target.value; desenharRecursos(alvo); };
    const med = $('#rc-med', alvo);
    if (med) med.onchange = ev => { RC.dados = null; trocarMedico(ev.target.value); };
    $('.segmento', alvo).onclick = ev => {
      const b = ev.target.closest('[data-rc-ver]');
      if (b){ RC.ver = b.dataset.rcVer; RC.cartao = ''; desenharRecursos(alvo); }
    };
    alvo.querySelectorAll('[data-rc-cartao]').forEach(c => {
      const ir = () => {
        const k = c.dataset.rcCartao;
        RC.cartao = k && RC.cartao !== k ? k : '';
        RC.ver = RC.cartao ? CARTOES_RECURSO[RC.cartao][0] : 'recursos';
        desenharRecursos(alvo);
      };
      c.onclick = ir;
      c.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); ir(); } };
    });
    const limparRc = $('#rc-limpar-cartao', alvo);
    if (limparRc) limparRc.onclick = () => { RC.cartao = ''; desenharRecursos(alvo); };
    // abre/fecha (recurso ou lote das glosas)
    $('#rc-lista', alvo).onclick = ev => {
      const cab = ev.target.closest('.lote-cabeca');
      if (!cab) return;
      const sec = cab.closest('.lote'), k = sec.dataset.lote, abrir = !sec.classList.contains('aberto');
      if (abrir) RC.abertos.add(k); else RC.abertos.delete(k);
      sec.classList.toggle('aberto', abrir);
      cab.setAttribute('aria-expanded', String(abrir));
      const corpo = $('.rolagem', sec);
      if (corpo) corpo.hidden = !abrir;
    };
  }

  // Um bloco por recurso enviado (convênio + data do recurso + lote).
  function listaRecursos(recursos){
    if (!recursos.length) return `<div class="vazio"><strong>Nada com esse filtro</strong>Mude o convênio ou a situação.</div>`;
    return recursos.map(r => {
      const k = `r|${r.convenio}|${r.data_recurso || ''}|${r.lote}`, aberto = RC.abertos.has(k);
      const pagos = r.pagamentos.length ? `pago em ${r.pagamentos.map(dataBR).join(', ')}` : '';
      return `
        <section class="lote${aberto ? ' aberto' : ''}" data-lote="${h(k)}">
          <button type="button" class="lote-cabeca" aria-expanded="${aberto}">
            <span class="lote-id">
              <span class="seta" aria-hidden="true"></span>
              <strong class="rc-data">${r.data_recurso ? `Recurso enviado em ${dataBR(r.data_recurso)}` : 'Recurso (data do envio não informada)'}</strong>
              <span class="chip conv">${h(nomeConv(r.convenio))}</span>
              <span class="quando">Lote ${h(r.lote || 'sem número')}${r.data_lote ? ` · faturado em ${dataBR(r.data_lote)}` : ''}${r.protocolos.length ? ` · protocolo do recurso ${h(r.protocolos.join(', '))}` : ''}</span>
            </span>
            <span class="lote-tot">
              <span>${r.guias} guia${r.guias === 1 ? '' : 's'}</span>
              <span>Recursado <b>${dinheiro(r.recursado)}</b></span>
              ${r.recebido >= 0.005 ? `<span>Recebido <b class="pos">${dinheiro(r.recebido)}</b>${pagos ? ` <small>${h(pagos)}</small>` : ''}</span>` : ''}
              ${r.a_receber >= 0.005 ? `<span>Acatado, a receber <b>${dinheiro(r.a_receber)}</b></span>` : ''}
              ${r.negado >= 0.005 ? `<span>Negado <b class="neg">${dinheiro(r.negado)}</b></span>` : ''}
              ${r.em_analise >= 0.005 ? `<span>Em análise <b>${dinheiro(r.em_analise)}</b></span>` : ''}
              <span class="sit-lote ${r.classe}">${h(r.situacao)}</span>
            </span>
          </button>
          <div class="rolagem" ${aberto ? '' : 'hidden'}>
          <table class="tabela-faturas cartoes-mobile">
            <thead><tr><th>Paciente</th><th>Guia</th><th>Data</th><th>Código</th><th>Procedimento</th><th>Faturado</th><th>Recursado</th><th>Recebido</th><th>Negado</th><th>Situação</th></tr></thead>
            <tbody>
              ${r.itens.map(it => `
                <tr>
                  <th scope="row" class="c-pac" data-r="">${h(it.paciente || '—')}${it.medico && !P.medico ? `<small class="quando bloco">${h(it.medico)}</small>` : ''}</th>
                  <td class="mono" data-r="Guia">${h(it.guia || '—')}</td>
                  <td class="mono" data-r="Data">${dataBR(it.data)}</td>
                  <td class="mono" data-r="Código">${h(it.codigo || '')}</td>
                  <td class="c-proc" data-r="Procedimento">${h(it.procedimento || '')}</td>
                  <td class="num" data-r="Faturado">${dinheiro(it.faturado)}</td>
                  <td class="num" data-r="Recursado">${dinheiro(it.recursado)}</td>
                  <td class="num" data-r="Recebido">${it.recebido >= 0.005 ? dinheiro(it.recebido) : it.a_receber >= 0.005 ? `${dinheiro(it.a_receber)} <small class="quando">a receber</small>` : '—'}</td>
                  <td class="num" data-r="Negado">${it.negado >= 0.005 ? dinheiro(it.negado) : '—'}</td>
                  <td data-r="Situação"><span class="sit-lote ${({ analise: 'recurso', negado: 'negado', a_receber: 'aguardando' })[it.situacao] || 'finalizado'}">${h(it.nome_situacao)}</span>${it.recebido >= 0.005 && it.data_pagamento ? `<small class="quando bloco">pago em ${dataBR(it.data_pagamento)}</small>` : ''}${it.motivo ? `<small class="motivo">Glosa: ${h(it.motivo)}</small>` : ''}${it.resposta ? `<small class="motivo">Resposta do convênio: ${h(it.resposta)}</small>` : ''}</td>
                </tr>`).join('')}
            </tbody>
          </table>
          </div>
        </section>`;
    }).join('');
  }

  // Glosas acatadas / em análise para recurso: agrupadas por lote (fechado, abre ao clicar).
  function listaGlosas(itens, tipo){
    if (!itens.length) return `<div class="vazio"><strong>${tipo === 'analise' ? 'Nenhuma glosa em análise para recurso' : 'Nenhuma glosa acatada'}</strong>${RC.conv ? 'Mude o convênio.' : ''}</div>`;
    const grupos = [], idx = {};
    itens.forEach(it => {
      const k = `${tipo}|${it.convenio}|${it.lote}`;
      if (!idx[k]){ idx[k] = { k, convenio: it.convenio, lote: it.lote, data_lote: it.data_lote, itens: [], valor: 0 }; grupos.push(idx[k]); }
      idx[k].itens.push(it); idx[k].valor += it.valor;
    });
    return grupos.map(g => {
      const aberto = RC.abertos.has(g.k), guias = new Set(g.itens.map(x => x.guia)).size;
      return `
        <section class="lote${aberto ? ' aberto' : ''}" data-lote="${h(g.k)}">
          <button type="button" class="lote-cabeca" aria-expanded="${aberto}">
            <span class="lote-id">
              <span class="seta" aria-hidden="true"></span>
              <span class="chip conv">${h(nomeConv(g.convenio))}</span>
              <strong>Lote ${h(g.lote || 'sem número')}</strong>
              ${g.data_lote ? `<span class="quando">${dataBR(g.data_lote)}</span>` : ''}
            </span>
            <span class="lote-tot">
              <span>${guias} guia${guias === 1 ? '' : 's'} · ${g.itens.length} ${g.itens.length === 1 ? 'item' : 'itens'}</span>
              <span>${tipo === 'analise' ? 'Glosado' : 'Glosa acatada'} <b>${dinheiro(g.valor)}</b></span>
              ${selo(tipo === 'analise' ? 'analise' : 'glosado')}
            </span>
          </button>
          <div class="rolagem" ${aberto ? '' : 'hidden'}>
          <table class="tabela-faturas cartoes-mobile">
            <thead><tr><th>Paciente</th><th>Guia</th><th>Data</th><th>Código</th><th>Procedimento</th><th>Faturado</th><th>Glosado</th><th>Motivo da glosa</th></tr></thead>
            <tbody>
              ${g.itens.map(it => `
                <tr>
                  <th scope="row" class="c-pac" data-r="">${h(it.paciente || '—')}${it.medico && !P.medico ? `<small class="quando bloco">${h(it.medico)}</small>` : ''}</th>
                  <td class="mono" data-r="Guia">${h(it.guia || '—')}</td>
                  <td class="mono" data-r="Data">${dataBR(it.data)}</td>
                  <td class="mono" data-r="Código">${h(it.codigo || '')}</td>
                  <td class="c-proc" data-r="Procedimento">${h(it.procedimento || '')}</td>
                  <td class="num" data-r="Faturado">${dinheiro(it.faturado)}</td>
                  <td class="num" data-r="Glosado">${dinheiro(it.valor)}</td>
                  <td data-r="Motivo"><small class="motivo">${h(it.motivo || '—')}</small></td>
                </tr>`).join('')}
            </tbody>
          </table>
          </div>
        </section>`;
    }).join('');
  }

  // Equipe: a mesma aba numa tela por cima (botão "Recursos" do prestador).
  async function abrirRecursos(prestadorId){
    const tela = $('#resumo');
    tela.hidden = false;
    document.body.classList.add('com-resumo');
    tela.innerHTML = `
      <div class="resumo-barra nao-imprimir lotes-barra"><strong>Recursos de glosa</strong><div class="resumo-botoes"><button type="button" class="botao fantasma" id="rc-fechar">Fechar</button></div></div>
      <div class="portal lotes-equipe" id="recursos-equipe"></div>`;
    $('#rc-fechar').onclick = fecharResumo;
    if (RC.dados && RC.dados.prestador.id !== prestadorId){ RC.dados = null; RC.conv = ''; RC.sit = ''; RC.ver = 'recursos'; RC.cartao = ''; RC.abertos = new Set(); }
    await telaRecursos($('#recursos-equipe'), prestadorId);
    tela.scrollTop = 0;
  }

  // ---------------------------------------------------------------- Excel (.xlsx sem biblioteca)
  // No formato do modelo: uma linha por lote e embaixo as linhas dos pagamentos picados; totais no
  // topo e no rodapé; valores em R$ e datas de verdade (o filtro do Excel funciona).
  function excelLotes(lotes, t){
    const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
    const col = i => { let s = ''; i++; while (i > 0){ const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
    const serial = iso => (Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000;
    // estilos: 0 normal, 1 cabeçalho, 2 R$, 3 data, 4 negrito, 5 R$ negrito, 6 título, 7 total (faixa), 8 total R$, 9 texto cinza
    const linhas = [];
    let r = 0;
    const cel = (c, v, s = 0) => {
      const ref = `${col(c)}${r}`;
      if (v === null || v === undefined || v === '') return s ? `<c r="${ref}" s="${s}"/>` : '';
      if (typeof v === 'number') return `<c r="${ref}" s="${s}"><v>${Math.round(v * 100) / 100}</v></c>`;
      if (typeof v === 'object' && v.data) return `<c r="${ref}" s="${s || 3}"><v>${serial(v.data)}</v></c>`;
      return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    };
    const linha = (cels, alt) => {
      r++;
      linhas.push(`<row r="${r}"${alt ? ` ht="${alt}" customHeight="1"` : ''}>${cels.map((x, i) => (x === undefined || x === '') ? '' : Array.isArray(x) ? cel(i, x[0], x[1]) : cel(i, x)).join('')}</row>`);
    };
    const d = LT.dados;
    linha([[`LOTES BRADESCO ${d.ano} · ${d.prestador.nome}`, 6]], 22);
    linha([[`${filtroTexto()} · gerado em ${CF().quandoBR(new Date())} · Faturas Med`, 9]]);
    r++;
    [['TOTAL FATURADO', t.faturado], ['TOTAL RECEBIDO', t.recebido], ['TOTAL GLOSA', t.glosa], ['AGUARDANDO PAGAMENTO', t.aguardando],
      ['RECURSO EM ANÁLISE', t.em_analise], ['RECURSO ACATADO', t.acatado], ['RECURSO RECEBIDO', t.recurso_recebido], ['RECURSO NEGADO', t.recurso_negado]]
      .forEach(([n, v]) => linha([[n, 4], undefined, [v, 5]]));
    r++;
    linha(COLUNAS_LOTE.map(c => [c[1].toUpperCase(), 1]), 30);
    const linhaCab = r;
    const num = (x, mostrarZero) => (x === null || x === undefined) ? '' : (Math.abs(x) >= 0.005 || mostrarZero ? [x, 2] : '');
    for (const l of lotes){
      for (const row of linhasDoLote(l)){
        const p = row.primeira;
        linha([
          p ? row.convenio : '', p && row.data_envio ? { data: row.data_envio } : '', p ? row.lote_num : '', p ? num(row.faturado, true) : '',
          num(row.recebido, p), row.data_pag ? { data: row.data_pag } : '', p ? num(row.glosa) : '', p ? num(row.aguardando) : '',
          p ? num(row.em_analise) : '', p ? num(row.acatado) : '', num(row.recurso_recebido), row.data_rec ? { data: row.data_rec } : '',
          p ? num(row.recurso_negado) : '', p ? row.situacao : '', p ? row.obs : '',
        ]);
      }
    }
    const fim = r;
    linha([['TOTAL', 7], [`${t.lotes} lotes`, 7], ['', 7], [t.faturado, 8], [t.recebido, 8], ['', 7], [t.glosa, 8], [t.aguardando, 8], [t.em_analise, 8], [t.acatado, 8], [t.recurso_recebido, 8], ['', 7], [t.recurso_negado, 8], ['', 7], ['', 7]]);
    const larguras = [20, 12, 14, 15, 15, 13, 13, 15, 13, 13, 15, 13, 14, 26, 70];
    const ultimaCol = col(COLUNAS_LOTE.length - 1);
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="${linhaCab}" topLeftCell="A${linhaCab + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${linhas.join('')}</sheetData>
<autoFilter ref="A${linhaCab}:${ultimaCol}${fim}"/>
<pageSetup paperSize="9" orientation="landscape"/>
</worksheet>`;
    const estilos = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00"/></numFmts>
<fonts count="5"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF0B60B5"/><name val="Calibri"/></font><font><sz val="9"/><color rgb="FF5E6772"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0B60B5"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7F0FA"/></patternFill></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="10">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center" horizontal="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="164" fontId="2" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
    const nomeAba = `LOTES ${d.ano}`;
    return zipSemCompressao({
      '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
      '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${nomeAba}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${nomeAba}'!$A$${linhaCab}:$${ultimaCol}$${fim}</definedName></definedNames></workbook>`,
      'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      'xl/worksheets/sheet1.xml': sheet,
      'xl/styles.xml': estilos,
    });
  }

  // ZIP "stored" (sem compressão) — basta para o .xlsx.
  let TABELA_CRC = null;
  function crc32(bytes){
    if (!TABELA_CRC){
      TABELA_CRC = new Uint32Array(256);
      for (let n = 0; n < 256; n++){ let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; TABELA_CRC[n] = c >>> 0; }
    }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = TABELA_CRC[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function zipSemCompressao(arquivos){
    const enc = new TextEncoder(), partes = [], central = [];
    let pos = 0;
    const agora = new Date();
    const hora = (agora.getHours() << 11) | (agora.getMinutes() << 5) | (agora.getSeconds() >> 1);
    const dia = ((agora.getFullYear() - 1980) << 9) | ((agora.getMonth() + 1) << 5) | agora.getDate();
    const nomes = Object.keys(arquivos);
    for (const nome of nomes){
      const n = enc.encode(nome), dados = enc.encode(arquivos[nome]), crc = crc32(dados);
      const loc = new DataView(new ArrayBuffer(30));
      loc.setUint32(0, 0x04034b50, true); loc.setUint16(4, 20, true); loc.setUint16(6, 0x0800, true); loc.setUint16(8, 0, true);
      loc.setUint16(10, hora, true); loc.setUint16(12, dia, true); loc.setUint32(14, crc, true);
      loc.setUint32(18, dados.length, true); loc.setUint32(22, dados.length, true); loc.setUint16(26, n.length, true); loc.setUint16(28, 0, true);
      partes.push(new Uint8Array(loc.buffer), n, dados);
      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true); cen.setUint16(10, 0, true);
      cen.setUint16(12, hora, true); cen.setUint16(14, dia, true); cen.setUint32(16, crc, true); cen.setUint32(20, dados.length, true); cen.setUint32(24, dados.length, true);
      cen.setUint16(28, n.length, true); cen.setUint32(42, pos, true);
      central.push(new Uint8Array(cen.buffer), n);
      pos += 30 + n.length + dados.length;
    }
    const tamCentral = central.reduce((s, x) => s + x.length, 0);
    const fim = new DataView(new ArrayBuffer(22));
    fim.setUint32(0, 0x06054b50, true); fim.setUint16(8, nomes.length, true); fim.setUint16(10, nomes.length, true);
    fim.setUint32(12, tamCentral, true); fim.setUint32(16, pos, true);
    const tudo = [...partes, ...central, new Uint8Array(fim.buffer)];
    const out = new Uint8Array(tudo.reduce((s, x) => s + x.length, 0));
    let o = 0; tudo.forEach(x => { out.set(x, o); o += x.length; });
    return out;
  }

  // ---------------------------------------------------------------- PDF (padrão da casa)
  // A4 deitada: logo Faturas Med no canto superior esquerdo; "Gustavo Vidal / Coordenador / data" no
  // canto superior direito; totais em cartões; a planilha com os pagamentos picados; sem nota de método.
  async function pdfLotes(lotes, t){
    await carregarPdfLib();
    const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
    const doc = await PDFDocument.create();
    const d = LT.dados;
    doc.setTitle(`Lotes Bradesco ${d.ano} - ${d.prestador.nome}`);
    doc.setAuthor('Faturas Med');
    const fonte = await doc.embedFont(StandardFonts.Helvetica);
    const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
    let logo = null;
    try { logo = await doc.embedPng(await logoPng()); } catch (e){ console.warn('logo', e); }
    const cor = hex => rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);
    const AZUL = cor('#0B60B5'), TINTA = cor('#0D2440'), CINZA = cor('#5E6772'), LINHA = cor('#D5DFEA'), FINA = cor('#F3F7FB'),
      VERDE = cor('#1B7F4B'), VERMELHO = cor('#B3261E'), BRANCO = rgb(1, 1, 1), LARANJA = cor('#B3611A'), CIANO = cor('#06AEE9');
    const tx = s => String(s ?? '').replace(/[^\x20-\x7E\xA0-\xFF–—•…‘’“”]/g, '?');
    const W = 841.89, H = 595.28, M = 26;
    const larg = (s, f, tam) => f.widthOfTextAtSize(tx(s), tam);
    const caber = (s, f, tam, w) => { s = String(s ?? ''); if (larg(s, f, tam) <= w) return s; while (s.length > 1 && larg(s + '…', f, tam) > w) s = s.slice(0, -1); return s + '…'; };
    let pagina, y, numPag = 0;
    const texto = (s, x, yy, { f = fonte, tam = 8, c = TINTA, alinhar = 'esq' } = {}) => {
      const w = larg(s, f, tam);
      pagina.drawText(tx(s), { x: alinhar === 'dir' ? x - w : alinhar === 'centro' ? x - w / 2 : x, y: yy, size: tam, font: f, color: c });
    };
    const hoje = CF().hojeISO().split('-').reverse().join('/');
    const COLS = [  // [chave, título, largura, tipo]
      ['convenio', 'CONVÊNIO', 44], ['data_envio', 'ENVIO', 40, 'data'], ['lote', 'PROTOCOLO', 48], ['faturado', 'FATURADO', 52, 'v'],
      ['recebido', 'RECEBIDO', 52, 'v'], ['data_pag', 'DATA PGTO', 40, 'data'], ['glosa', 'GLOSA', 45, 'v'], ['aguardando', 'AGUARDANDO', 50, 'v'],
      ['em_analise', 'REC. ANÁLISE', 46, 'v'], ['acatado', 'ACATADO', 45, 'v'], ['recurso_recebido', 'REC. RECEBIDO', 52, 'v'], ['data_rec', 'DATA REC.', 40, 'data'],
      ['recurso_negado', 'REC. NEGADO', 48, 'v'], ['situacao', 'SITUAÇÃO', 76], ['obs', 'OBSERVAÇÃO', 0],
    ];
    let x0 = M; COLS.forEach(c => { c.x = x0; x0 += c[2]; });
    COLS[COLS.length - 1][2] = W - M - COLS[COLS.length - 1].x;
    const moedaPdf = v => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const cabecalhoTabela = () => {
      pagina.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 18, color: TINTA });
      COLS.forEach(c => texto(c[1], c[3] === 'v' ? c.x + c[2] - 3 : c.x + 3, y, { f: negrito, tam: 5.8, c: BRANCO, alinhar: c[3] === 'v' ? 'dir' : 'esq' }));
      y -= 18;
    };
    const novaPagina = primeira => {
      pagina = doc.addPage([W, H]); numPag++;
      y = H - M;
      if (logo){ const lw = primeira ? 150 : 110, lh = lw * logo.height / logo.width; pagina.drawImage(logo, { x: M, y: y - lh, width: lw, height: lh }); }
      texto('Gustavo Vidal', W - M, y - 10, { f: negrito, tam: 10, alinhar: 'dir' });
      texto('Coordenador', W - M, y - 22, { tam: 8.5, c: CINZA, alinhar: 'dir' });
      texto(hoje, W - M, y - 33, { tam: 8.5, c: CINZA, alinhar: 'dir' });
      y -= 52;
      texto(`LOTES BRADESCO ${d.ano} · ${d.prestador.nome}`, M, y, { f: negrito, tam: primeira ? 13 : 10, c: AZUL });
      texto(filtroTexto(), W - M, y, { tam: 8, c: CINZA, alinhar: 'dir' });
      y -= 8;
      pagina.drawRectangle({ x: M, y, width: W - 2 * M, height: 2, color: AZUL });
      y -= 18;
      texto(RODAPE_EMPRESA, W / 2, 14, { tam: 6.5, c: CINZA, alinhar: 'centro' });
      texto(`página ${numPag}`, W - M, 14, { tam: 6.5, c: CINZA, alinhar: 'dir' });
    };
    novaPagina(true);
    const cards = [['FATURADO', t.faturado, TINTA], ['RECEBIDO', t.recebido, AZUL], ['GLOSA', t.glosa, LARANJA], ['AGUARDANDO PAGAMENTO', t.aguardando, CIANO],
      ['RECURSO EM ANÁLISE', t.em_analise, CINZA], ['RECURSO RECEBIDO', t.recurso_recebido, VERDE], ['RECURSO NEGADO', t.recurso_negado, VERMELHO]];
    const gap = 6, cw = (W - 2 * M - gap * (cards.length - 1)) / cards.length;
    cards.forEach(([rot, val, c], i) => {
      const cx = M + i * (cw + gap);
      pagina.drawRectangle({ x: cx, y: y - 28, width: cw, height: 36, color: FINA });
      pagina.drawRectangle({ x: cx, y: y + 6, width: cw, height: 2, color: c });
      texto(rot, cx + 6, y - 4, { f: negrito, tam: 6, c: CINZA });
      texto(`R$ ${moedaPdf(val)}`, cx + 6, y - 20, { f: negrito, tam: 10 });
    });
    texto(`${t.lotes} lote${t.lotes === 1 ? '' : 's'} · ${t.guias} guias${t.faturado ? ` · glosa = ${pct(t.glosa / t.faturado * 100)} do faturado` : ''}${t.recursado >= 0.01 ? ` · recursado R$ ${moedaPdf(t.recursado)} · acatado R$ ${moedaPdf(t.acatado)}` : ''}`, M, y - 42, { tam: 7.5, c: CINZA });
    y -= 62;
    cabecalhoTabela();
    const ALT = 10.5, BASE = 34;
    lotes.forEach((l, li) => {
      const rows = linhasDoLote(l);
      if (y - ALT * rows.length < BASE){ novaPagina(false); cabecalhoTabela(); }
      if (li % 2) pagina.drawRectangle({ x: M, y: y - 3.5 - ALT * (rows.length - 1), width: W - 2 * M, height: ALT * rows.length, color: FINA });
      rows.forEach(row => {
        if (y < BASE){ novaPagina(false); cabecalhoTabela(); }
        COLS.forEach(c => {
          const [k, , w, tipo] = c;
          const val = k === 'lote' ? (row.primeira ? row.lote_num : '') : row[k];
          if (tipo === 'v'){
            if (val === null || val === undefined) return;
            const n = Number(val) || 0;
            const s = n >= 0.005 || (row.primeira && (k === 'recebido' || k === 'faturado')) ? moedaPdf(n) : '';
            if (!s) return;
            const opc = { tam: 6.7 };
            if ((k === 'glosa' || k === 'recurso_negado') && n >= 0.005) opc.c = VERMELHO;
            if (k === 'recurso_recebido') opc.c = VERDE;
            if (k === 'faturado') opc.f = negrito;
            texto(s, c.x + w - 3, y, { ...opc, alinhar: 'dir' });
            return;
          }
          let s = tipo === 'data' ? (val ? dataBR(val) : '') : (row.primeira ? (val || '') : '');
          if (k === 'convenio' && s) s = s.replace('Bradesco ', '');
          if (!s) return;
          let opc = { tam: 6.7 };
          if (k === 'situacao') opc = { tam: 6.3, f: negrito, c: l.classe === 'finalizado' ? VERDE : l.classe === 'aguardando' ? AZUL : LARANJA };
          if (k === 'obs') opc = { tam: 5.8, c: CINZA };
          if (k === 'lote') opc.f = negrito;
          texto(caber(s, opc.f || fonte, opc.tam, w - 6), c.x + 3, y, opc);
        });
        y -= ALT;
      });
      pagina.drawLine({ start: { x: M, y: y + ALT - 3.5 }, end: { x: W - M, y: y + ALT - 3.5 }, thickness: 0.4, color: LINHA });
    });
    if (y < BASE + 14) novaPagina(false);
    y -= 6;
    pagina.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 18, color: TINTA });
    texto(`TOTAL · ${t.lotes} LOTES`, M + 4, y, { f: negrito, tam: 7, c: BRANCO });
    COLS.forEach(c => { if (c[3] === 'v') texto(moedaPdf(t[c[0]]), c.x + c[2] - 3, y, { f: negrito, tam: 6.5, c: BRANCO, alinhar: 'dir' }); });
    return doc.save();
  }

  // ================================================================ EQUIPE: aba Prestadores
  // Gustavo 09/12/2026: saiu a lista "Documentos enviados" da equipe (os documentos continuam
  // no portal de cada prestador; editar/excluir saiu junto com a lista).
  const E = { admin: null, categoria: 'protocolo' };

  async function equipe(caixa){
    caixa.innerHTML = `<div class="carregando">Carregando…</div>`;
    try {
      E.admin = await CF().api('/api/admin?acao=dados');
      CF().estado.admin = E.admin;
    } catch (e){ caixa.innerHTML = `<div class="vazio"><strong>Não deu para carregar</strong>${h(e.message)}</div>`; return; }
    const { prestadores } = E.admin;
    const ativos = prestadores.filter(p => p.ativo);
    caixa.innerHTML = `
      <div class="equipe-prest">
        <section class="painel prest-coluna">
          <div class="bloco-titulo">
            <h2>Prestadores <small class="contagem" id="prest-contagem">${prestadores.length}</small></h2>
            <label class="busca"><span class="sr-only">Pesquisar prestador</span>
              <input type="search" id="busca-prest" placeholder="Pesquisar prestador…" autocomplete="off" value="${h(E.buscaPrest || '')}">
            </label>
          </div>
          <p class="sub">Médicos e clínicas com acesso ao portal. O nome é o mesmo da pasta das planilhas em CONTROLE DE PAGAMENTO. O login do prestador se cria em <b>Acessos</b>.</p>
          <ul class="lista-simples prestadores rolavel" id="lista-prest">
            ${prestadores.length ? prestadores.map(p => `
              <li class="${p.ativo ? '' : 'inativo'}" data-nome="${h(semAcento(p.nome))}">
                <div class="info">
                  <strong>${h(p.nome)}</strong>
                  <small>${p.usuarios} acesso${p.usuarios === 1 ? '' : 's'} · ${p.linhas.toLocaleString('pt-BR')} linhas · ${p.documentos} documento${p.documentos === 1 ? '' : 's'}${p.ativo ? '' : ' · desativado'}</small>
                  ${p.sincronizacoes.length ? `<small class="sync">${p.sincronizacoes.map(s => `${h(s.convenio)} ${s.linhas} (${h(CF().quandoBR(s.quando))})`).join(' · ')}</small>` : '<small class="sync">Ainda não sincronizado.</small>'}
                </div>
                <div class="acoes-li">
                  <button type="button" class="link" data-ver-resumo="${p.id}" ${p.linhas ? '' : 'disabled'}>Resumo</button>
                  ${(p.abas_extras || []).includes('lotes') ? `<button type="button" class="link" data-ver-lotes="${p.id}" ${p.linhas ? '' : 'disabled'}>Lotes Bradesco</button>` : ''}
                  ${(p.abas_extras || []).includes('recursos') ? `<button type="button" class="link" data-ver-recursos="${p.id}" ${p.linhas ? '' : 'disabled'}>Recursos</button>` : ''}
                  <button type="button" class="link" data-renomear-p="${p.id}">Renomear</button>
                  <button type="button" class="link ${p.ativo ? 'perigo' : ''}" data-ativo-p="${p.id}" data-valor="${!p.ativo}">${p.ativo ? 'Desativar' : 'Reativar'}</button>
                </div>
              </li>`).join('') : '<li><div class="info"><small>Nenhum prestador cadastrado ainda.</small></div></li>'}
          </ul>
          <form id="form-prestador" class="form-linha">
            <label class="campo"><span>Novo prestador</span><input name="nome" maxlength="120" placeholder="Ex.: VINICIUS ANTUNES" required></label>
            <button class="botao primario" type="submit">Cadastrar</button>
          </form>
          <p class="erro" id="erro-prestador" role="alert"></p>
        </section>

        <section class="painel">
          <h2>Enviar documento</h2>
          <p class="sub">PDF que o prestador vai ver e baixar no portal dele.</p>
          <form id="form-doc" class="form-grade" novalidate>
            <div class="inteiro segmento grande" role="group" aria-label="Tipo de documento">
              <button type="button" data-cat="protocolo" aria-pressed="${E.categoria === 'protocolo'}">Protocolo enviado</button>
              <button type="button" data-cat="repasse" aria-pressed="${E.categoria === 'repasse'}">Documento de repasse</button>
            </div>
            <label class="campo"><span>Prestador</span>
              <select name="prestador_id" required>${ativos.map(p => `<option value="${p.id}">${h(p.nome)}</option>`).join('') || '<option value="">Cadastre um prestador</option>'}</select>
            </label>
            <label class="campo" id="campo-medico" hidden><span>Médico <small>(clínica com vários)</small></span>
              <select name="medico"><option value="">Clínica inteira</option></select>
              <small>Documento de um médico só aparece para ele; da clínica inteira aparece para todos.</small>
            </label>
            <label class="campo"><span>Competência</span>
              <input name="competencia" inputmode="numeric" placeholder="MM/AAAA" maxlength="7" autocomplete="off" required>
              <small id="dica-comp">Envio até o 5º dia útil = competência anterior.</small>
            </label>
            <label class="campo"><span>Convênio <small data-so="repasse">(opcional)</small></span>
              <select name="convenio"><option value="">—</option>${E.admin.convenios_prestador.map(c => `<option>${h(c)}</option>`).join('')}</select>
            </label>
            <label class="campo" data-so="protocolo"><span>Número do protocolo</span><input name="numero" maxlength="60" autocomplete="off"></label>
            <label class="campo" data-so="protocolo"><span>Data de envio</span><input name="data_envio" type="date" max="${CF().hojeISO()}"></label>
            <label class="campo" data-so="repasse"><span>Tipo</span>
              <select name="tipo">${E.admin.tipos_repasse.map(t => `<option>${h(t)}</option>`).join('')}</select>
            </label>
            <label class="campo" data-so="protocolo"><span>Previsão de pagamento</span><input name="previsao_pagamento" type="date">
              <small id="dica-prev">Sugerida pela regra do convênio; pode mudar.</small></label>
            <label class="campo inteiro"><span>Observação</span><input name="observacao" maxlength="500" autocomplete="off" placeholder="Opcional"></label>
            <label class="soltar inteiro" id="doc-soltar">
              <input type="file" name="pdf" accept="application/pdf,.pdf">
              <strong>Arraste o PDF aqui ou <u>escolha o arquivo</u></strong>
              <small id="doc-arquivo">Só PDF.</small>
            </label>
            <p class="erro inteiro" id="erro-doc" role="alert"></p>
            <div class="inteiro"><button class="botao primario largo" type="submit" id="btn-doc">Salvar documento</button></div>
          </form>
        </section>

      </div>`;
    ligarEquipe(caixa);
  }

  function semAcento(t){ return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim(); }

  // Filtro da lista de prestadores (pelo nome, sem acento). Mantém o que foi
  // digitado quando a tela se redesenha.
  function filtrarPrestadores(){
    const termo = semAcento(E.buscaPrest);
    let vistos = 0;
    $$('#lista-prest li[data-nome]').forEach(li => {
      const mostra = !termo || li.dataset.nome.includes(termo);
      li.hidden = !mostra; if (mostra) vistos++;
    });
    const total = $$('#lista-prest li[data-nome]').length;
    const c = $('#prest-contagem'); if (c) c.textContent = termo ? `${vistos} de ${total}` : String(total);
    const vazio = $('#lista-prest .sem-resultado');
    if (termo && !vistos){
      if (!vazio) $('#lista-prest').insertAdjacentHTML('beforeend', `<li class="vazio-li sem-resultado">Nenhum prestador com "${h(E.buscaPrest)}".</li>`);
    } else if (vazio) vazio.remove();
  }

  function ligarEquipe(caixa){
    filtrarPrestadores();
    $('#busca-prest').oninput = ev => { E.buscaPrest = ev.target.value; filtrarPrestadores(); };

    $('#form-prestador').onsubmit = async ev => {
      ev.preventDefault();
      try {
        await CF().api('/api/admin?acao=prestador', { method: 'POST', body: JSON.stringify({ nome: ev.target.nome.value }) });
        CF().aviso('Prestador cadastrado.'); equipe($('#conteudo'));
      } catch (e){ $('#erro-prestador').textContent = e.message; }
    };

    // ---- formulário do documento
    const f = $('#form-doc');
    // Médico: só aparece quando o prestador escolhido tem médicos nas planilhas.
    const atualizarMedicos = () => {
      const pr = E.admin.prestadores.find(x => String(x.id) === f.prestador_id.value);
      const ms = (pr && pr.medicos) || [];
      $('#campo-medico').hidden = !ms.length;
      f.medico.innerHTML = `<option value="">Clínica inteira</option>` + ms.map(m => `<option>${h(m)}</option>`).join('');
    };
    atualizarMedicos();
    f.prestador_id.addEventListener('change', atualizarMedicos);
    let arquivo = null;
    const ajustar = () => {
      $$('[data-cat]', f).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.cat === E.categoria)));
      $$('[data-so]', f).forEach(el => { el.hidden = el.dataset.so !== E.categoria; });
    };
    ajustar();
    $('.segmento', f).onclick = ev => { const b = ev.target.closest('[data-cat]'); if (b){ E.categoria = b.dataset.cat; ajustar(); } };
    f.competencia.oninput = () => {
      let v = f.competencia.value.replace(/\D/g, '').slice(0, 6);
      if (v.length > 2) v = v.slice(0, 2) + '/' + v.slice(2);
      f.competencia.value = v;
      f.competencia.dataset.mexido = v ? '1' : '';
    };
    // Competência sugerida pela data de envio (regra da casa: até o dia 10 é
    // a competência anterior). Pode ser editada; se editar, não muda mais sozinha.
    const sugerirComp = () => {
      const c = competenciaPelaData(f.data_envio.value, f.convenio.value);
      if (c && !f.competencia.dataset.mexido){
        f.competencia.value = compBR(c);
        $('#dica-comp').textContent = /^UNIMED/.test(f.convenio.value) ? 'Unimed: mês do envio.' : 'Sugerida pela data de envio (até o 5º dia útil = mês anterior).';
      }
    };
    // Previsão de pagamento sugerida pela tabela de regras do servidor
    // (Bradesco por tipo de guia do lote, Unimed/Petrobrás último dia útil do mês
    // seguinte à competência, Mediservice dia 28; outros: vazio). Editou, não muda mais.
    const sugerirPrevisao = async () => {
      if (f.previsao_pagamento.dataset.mexido) return;
      const m = f.competencia.value.match(/^(0[1-9]|1[0-2])\/(\d{4})$/);
      // número + prestador: o servidor acha o tipo de guia do lote (Bradesco conta os dias pelo tipo)
      const q = new URLSearchParams({ acao: 'sugerir-previsao', convenio: f.convenio.value, data_envio: f.data_envio.value, competencia: m ? `${m[2]}-${m[1]}` : '', numero: f.numero.value.trim(), prestador: f.prestador_id.value });
      try {
        const r = await CF().api(`/api/documentos?${q}`);
        if (f.previsao_pagamento.dataset.mexido) return;
        f.previsao_pagamento.value = r.previsao || '';
        $('#dica-prev').textContent = r.previsao ? 'Sugerida pela regra do convênio; pode mudar.' : 'Sem regra para este convênio: preencha se souber.';
      } catch {}
    };
    f.previsao_pagamento.oninput = () => { f.previsao_pagamento.dataset.mexido = f.previsao_pagamento.value ? '1' : ''; };
    f.data_envio.onchange = () => { sugerirComp(); sugerirPrevisao(); };
    f.convenio.addEventListener('change', () => { sugerirComp(); sugerirPrevisao(); });
    f.competencia.addEventListener('change', sugerirPrevisao);
    f.numero.addEventListener('change', sugerirPrevisao);
    const receber = lista => {
      const a = lista && lista[0];
      if (!a) return;
      if (!(/\.pdf$/i.test(a.name) || a.type === 'application/pdf')){ $('#erro-doc').textContent = 'Escolha um arquivo PDF.'; return; }
      arquivo = a;
      $('#erro-doc').textContent = '';
      $('#doc-arquivo').textContent = `${a.name} · ${CF().tamanhoBR(a.size)}`;
      // Sugere competência e número a partir do nome ("... 10.2026 ... 232670955 - CAPA.pdf").
      const comp = a.name.match(/(\d{2})[.\-/](20\d{2})/);
      if (comp && !f.competencia.value && !f.data_envio.value) f.competencia.value = `${comp[1]}/${comp[2]}`;
      const num = a.name.match(/\b(\d{8,12})\b/);
      if (num && E.categoria === 'protocolo' && !f.numero.value) f.numero.value = num[1];
    };
    f.pdf.onchange = () => { receber(f.pdf.files); f.pdf.value = ''; };
    const soltar = $('#doc-soltar');
    ['dragenter', 'dragover'].forEach(t => soltar.addEventListener(t, ev => { ev.preventDefault(); soltar.classList.add('sobre'); }));
    ['dragleave', 'drop'].forEach(t => soltar.addEventListener(t, ev => { ev.preventDefault(); soltar.classList.remove('sobre'); }));
    soltar.addEventListener('drop', ev => receber(ev.dataTransfer.files));

    f.onsubmit = async ev => {
      ev.preventDefault();
      const erro = $('#erro-doc');
      erro.textContent = '';
      const m = f.competencia.value.match(/^(0[1-9]|1[0-2])\/(\d{4})$/);
      if (!m){ erro.textContent = 'Digite a competência como MM/AAAA (ex.: 10/2026).'; f.competencia.focus(); return; }
      if (!arquivo){ erro.textContent = 'Escolha o PDF.'; return; }
      const meta = {
        categoria: E.categoria, prestador_id: f.prestador_id.value, competencia: `${m[2]}-${m[1]}`, convenio: f.convenio.value,
        numero: E.categoria === 'protocolo' ? f.numero.value.trim() : '', data_envio: E.categoria === 'protocolo' ? f.data_envio.value : '',
        tipo: E.categoria === 'repasse' ? f.tipo.value : '', observacao: f.observacao.value.trim(),
        previsao_pagamento: E.categoria === 'protocolo' ? f.previsao_pagamento.value : '',
        medico: $('#campo-medico').hidden ? '' : f.medico.value,
      };
      if (meta.categoria === 'protocolo' && (!meta.convenio || !meta.numero || !meta.data_envio)){
        erro.textContent = 'Protocolo precisa de convênio, número e data de envio.'; return;
      }
      const botao = $('#btn-doc');
      botao.disabled = true; botao.textContent = 'Enviando…';
      try {
        await enviarDocumento(meta, arquivo, p => { botao.textContent = `Enviando… ${Math.round(p * 100)}%`; });
        CF().aviso(`${meta.categoria === 'protocolo' ? 'Protocolo' : 'Documento'} salvo.`);
        equipe($('#conteudo'));
      } catch (e){ erro.textContent = e.message; }
      finally { botao.disabled = false; botao.textContent = 'Salvar documento'; }
    };

    caixa.onclick = async ev => {
      const t = ev.target.closest('[data-renomear-p],[data-ativo-p],[data-ver-resumo],[data-ver-lotes],[data-ver-recursos]');
      if (!t) return;
      try {
        if (t.dataset.renomearP){
          const p = E.admin.prestadores.find(x => x.id === Number(t.dataset.renomearP));
          const nome = await CF().pedirTexto('Renomear prestador', 'Nome (igual ao da pasta das planilhas)', p.nome);
          if (nome === null || nome === p.nome) return;
          await CF().api('/api/admin?acao=prestador-editar', { method: 'POST', body: JSON.stringify({ id: p.id, nome }) });
          CF().aviso('Prestador renomeado.');
        } else if (t.dataset.ativoP){
          const p = E.admin.prestadores.find(x => x.id === Number(t.dataset.ativoP));
          const ativar = t.dataset.valor === 'true';
          if (!ativar && !(await CF().confirmar({ titulo: `Desativar ${h(p.nome)}?`, texto: 'Os acessos desse prestador deixam de entrar na hora. Os dados continuam guardados.', botao: 'Desativar', perigo: true }))) return;
          await CF().api('/api/admin?acao=prestador-editar', { method: 'POST', body: JSON.stringify({ id: p.id, ativo: ativar }) });
          CF().aviso(ativar ? 'Prestador reativado.' : 'Prestador desativado.');
        } else if (t.dataset.verLotes){
          return abrirLotes(Number(t.dataset.verLotes));
        } else if (t.dataset.verRecursos){
          return abrirRecursos(Number(t.dataset.verRecursos));
        } else if (t.dataset.verResumo){
          const comp = await CF().pedirTexto('Resumo de faturamento', 'Competência (MM/AAAA)', compBR(CF().hojeISO().slice(0, 7)));
          const m = comp && comp.match(/^(0[1-9]|1[0-2])\/(\d{4})$/);
          if (!m){ if (comp !== null) CF().aviso('Competência inválida. Use MM/AAAA.', true); return; }
          return abrirResumo(`${m[2]}-${m[1]}`, Number(t.dataset.verResumo));
        }
        equipe($('#conteudo'));
      } catch (e){ CF().aviso(e.message, true); }
    };
  }

  // Produção: PDF vai direto para o Blob privado; local: passa pelo servidor.
  async function enviarDocumento(meta, arquivo, progresso){
    if (!CF().estado.direto){
      const q = new URLSearchParams({ acao: 'enviar', ...meta, nome: arquivo.name });
      return CF().enviarPdfPeloServidor(`/api/documentos?${q}`, arquivo, progresso);
    }
    const caminho = `prestador-${meta.prestador_id}/${meta.categoria}/${meta.competencia}/${CF().slug(arquivo.name.replace(/\.pdf$/i, '')).slice(0, 80)}-${Date.now()}.pdf`;
    let r;
    try {
      r = await VercelBlob.upload(caminho, arquivo, {
        access: 'private', handleUploadUrl: '/api/upload', contentType: 'application/pdf',
        multipart: arquivo.size > 20 * 1024 * 1024,
        onUploadProgress: p => progresso((p.percentage || 0) / 100),
      });
    } catch (e){
      console.error('upload direto:', e);
      throw new Error('Não foi possível enviar o PDF. Confira a internet e tente de novo.');
    }
    return CF().api('/api/documentos?acao=registrar', { method: 'POST', body: JSON.stringify({ ...meta, chave: r.pathname, nome: arquivo.name, tamanho: arquivo.size }) });
  }

  // ================================================================ EQUIPE: aba Prestadores ativos
  // Gustavo 09/12/2026: quem já tem acesso liberado (login de prestador ativo), quem ainda
  // falta liberar (cadastro + lista PRESTADORES do sync), último acesso e última sincronização.
  const A = { dados: null, filtro: '', busca: '' };

  function horaBrasilia(ts){
    if (!ts) return '';
    const p = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(new Date(ts)).map(x => [x.type, x.value]));
    return `${p.day}/${p.month}/${p.year} às ${p.hour}:${p.minute}`;
  }

  async function ativos(caixa){
    caixa.innerHTML = `<div class="carregando">Carregando…</div>`;
    try { A.dados = await CF().api('/api/admin?acao=ativos'); }
    catch (e){ caixa.innerHTML = `<div class="vazio"><strong>Não deu para carregar</strong>${h(e.message)}</div>`; return; }
    const ps = A.dados.prestadores;
    const n = g => ps.filter(p => p.grupo === g).length;
    caixa.innerHTML = `
      <section class="painel">
        <div class="bloco-titulo" style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap">
          <h2 style="margin:0">Prestadores ativos <small class="contagem" id="ativos-contagem"></small></h2>
          <div class="filtros-portal compacto">
            <div class="segmento" role="group" aria-label="Filtro" id="ativos-filtro">
              <button type="button" data-f="" aria-pressed="${A.filtro === ''}">Todos (${ps.length})</button>
              <button type="button" data-f="enviado" aria-pressed="${A.filtro === 'enviado'}">Acesso enviado (${n('enviado')})</button>
              <button type="button" data-f="criado" aria-pressed="${A.filtro === 'criado'}">Login criado, acesso não enviado (${n('criado')})</button>
              <button type="button" data-f="sem" aria-pressed="${A.filtro === 'sem'}">Sem login (${n('sem')})</button>
            </div>
            <label class="busca"><span class="sr-only">Pesquisar prestador</span>
              <input type="search" id="busca-ativos" placeholder="Pesquisar prestador…" autocomplete="off" value="${h(A.busca)}">
            </label>
          </div>
        </div>
        <p class="sub">Marque <b>Acesso enviado</b> quando mandar login e senha ao prestador (fica quem marcou e quando; dá para desmarcar). Só vale a marcação manual. Sem login = falta criar ou reativar o login em <b>Acessos</b>.
          Último acesso em horário de Brasília; a contagem de entradas começou em 09/12/2026.${A.dados.lista_sync ? '' : ' <b>Lista do sync não encontrada</b>: só os cadastrados aparecem.'}</p>
        <div class="rolagem">
          <table class="tabela-faturas cartoes-mobile">
            <thead><tr><th>Prestador</th><th>Situação</th><th>Acesso enviado</th><th>Login</th><th>Último acesso</th><th>Entradas</th><th>Última sincronização</th></tr></thead>
            <tbody id="ativos-corpo"></tbody>
          </table>
        </div>
      </section>`;
    desenharAtivos();
    $('#ativos-filtro').onclick = ev => {
      const b = ev.target.closest('[data-f]'); if (!b) return;
      A.filtro = b.dataset.f;
      $$('#ativos-filtro [data-f]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.f === A.filtro)));
      desenharAtivos();
    };
    $('#busca-ativos').oninput = ev => { A.busca = ev.target.value; desenharAtivos(); };
    $('#ativos-corpo').onchange = async ev => {
      const cx = ev.target.closest('[data-enviado]'); if (!cx) return;
      cx.disabled = true;
      try {
        await CF().api('/api/admin?acao=acesso-enviado', { method: 'POST', body: JSON.stringify({ id: Number(cx.dataset.enviado), enviado: cx.checked }) });
        CF().aviso(cx.checked ? 'Marcado: acesso enviado.' : 'Desmarcado.');
        ativos(caixa);
      } catch (e){ cx.checked = !cx.checked; cx.disabled = false; CF().aviso(e.message, true); }
    };
  }

  function desenharAtivos(){
    const ps = A.dados.prestadores;
    const termo = semAcento(A.busca);
    const lista = ps.filter(p => (A.filtro === '' || A.filtro === p.grupo) && (!termo || semAcento(p.nome).includes(termo)));
    $('#ativos-contagem').textContent = lista.length === ps.length ? String(ps.length) : `${lista.length} de ${ps.length}`;
    const situacao = p => {
      if (p.grupo === 'enviado') return '<span class="selo prestador">acesso enviado</span>';
      if (p.grupo === 'criado') return '<span class="selo faturas">login criado</span> <small class="quando">acesso não enviado</small>';
      let motivo = 'sem login';
      if (p.nao_cadastrado) motivo = 'não cadastrado';
      else if (!p.ativo) motivo = 'prestador desativado';
      else if (p.logins.length) motivo = 'login desativado';
      return `<span class="selo off">sem login</span> <small class="quando">${motivo}</small>`;
    };
    const enviado = p => !p.id ? '—' : `<label class="marcar"><input type="checkbox" data-enviado="${p.id}" ${p.acesso_enviado_em ? 'checked' : ''}> enviado</label>`
      + (p.acesso_enviado_em ? `<br><small class="quando">${h(horaBrasilia(p.acesso_enviado_em))} · ${h(p.acesso_enviado_por || '')}</small>` : '');
    $('#ativos-corpo').innerHTML = lista.length ? lista.map(p => `
      <tr>
        <th>${h(p.nome)}${p.junto_de ? `<br><small class="quando">planilhas entram em ${h(p.junto_de)}</small>` : ''}${p.id && !p.na_lista_sync ? '<br><small class="quando">fora da lista do sync</small>' : ''}</th>
        <td data-r="Situação">${situacao(p)}</td>
        <td data-r="Acesso enviado">${enviado(p)}</td>
        <td data-r="Login" class="mono">${p.logins.length ? p.logins.map(x => `${h(x.login)}${x.ativo ? '' : ' <small class="quando">(desativado)</small>'}`).join('<br>') : '—'}</td>
        <td data-r="Último acesso">${p.logins.length ? (p.ultimo_acesso ? h(horaBrasilia(p.ultimo_acesso)) : '<span class="quando">nunca entrou</span>') : '—'}</td>
        <td data-r="Entradas" class="num">${p.logins.length ? (p.total_acessos || (p.ultimo_acesso ? '—' : '0')) : '—'}</td>
        <td data-r="Última sincronização">${p.ultima_sync ? h(horaBrasilia(p.ultima_sync)) : '<span class="quando">nunca sincronizado</span>'}</td>
      </tr>`).join('') : '<tr><td colspan="7">Nenhum prestador.</td></tr>';
  }

  window.CFPrestador = { portal, equipe, ativos, abrirResumo, abrirLotes, abrirRecursos };
})();
