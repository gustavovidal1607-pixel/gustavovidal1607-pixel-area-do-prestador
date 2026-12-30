// Portal do prestador: números do faturamento vindos das planilhas.
//   GET /api/prestador?acao=painel                 -> totais por competência + convênio
//   GET /api/prestador?acao=faturas&mes=AAAA-MM[&convenio=X] -> linhas (procedimentos) do mês
//   GET /api/prestador?acao=resumo&mes=AAAA-MM     -> resumo por convênio + tipo de guia
//   GET /api/prestador?acao=recursos               -> recursos de glosa, glosas acatadas e em análise para recurso
//   GET /api/prestador?acao=protocolo-pacientes&docs=ID,... -> pacientes de cada protocolo (capa + listagem)
//   GET /api/prestador?acao=lancamentos            -> lançamentos do Hospital Unimed em outros convênios (aba LANÇAMENTOS)
//   GET /api/prestador?acao=cirurgias              -> cirurgias de hospital com a situação (aba Cirurgias, só NILBERTO)
//   Todas aceitam &medico=NOME (só esse médico), &medico=- (linhas sem médico) ou nada (tudo junto).
//
// O prestador só enxerga o próprio cadastro (vem da sessão, nunca do
// parâmetro). A equipe Faturas Med pode consultar um prestador com &prestador=ID.

const L = require('./_lib');

const SITUACOES_SOBREPOSTAS = [
  { prestador: 'NILBERTO SIQUEIRA', convenio: 'SULAMERICA', competencia: '2026-10', texto: 'Prazo vencido - Aberto chamado na Operadora.' },
];

module.exports = L.rota(async (req, res) => {
  const u = await L.exigirUsuario(req, res, ['prestador', 'faturas']);
  if (!u) return;
  if (req.method !== 'GET') return L.responder(res, 405, { erro: 'Método não permitido.' });
  const db = await L.prepararBanco();
  const p = L.parametros(req);
  const acao = p.get('acao');

  // Prestador: sempre o próprio cadastro. Se tentar pedir outro (&prestador=X), recusa.
  if (u.perfil === 'prestador' && p.get('prestador') && Number(p.get('prestador')) !== u.prestador_id){
    return L.responder(res, 403, { erro: 'Você só pode ver os seus próprios dados.' });
  }
  const prestadorId = u.perfil === 'prestador' ? u.prestador_id : Number(p.get('prestador'));
  if (!Number.isInteger(prestadorId) || prestadorId <= 0) return L.responder(res, 400, { erro: 'Escolha o prestador.' });
  const [prestador] = await db.query(`SELECT id, nome FROM prestadores WHERE id = $1`, [prestadorId]);
  if (!prestador) return L.responder(res, 404, { erro: 'Prestador não encontrado.' });

  // Médico dentro do prestador (clínica com vários médicos): '' = todos, '-' = sem médico, NOME = só ele.
  const medico = (p.get('medico') || '').trim().toUpperCase() || null;
  const medicos = (await db.query(`SELECT DISTINCT medico FROM producao WHERE prestador_id = $1 AND medico IS NOT NULL ORDER BY medico`, [prestadorId])).map(x => x.medico);
  const [{ n: semMedico }] = await db.query(`SELECT count(*)::int AS n FROM producao WHERE prestador_id = $1 AND medico IS NULL`, [prestadorId]);
  const infoMedico = { medico: medico || '', medicos, sem_medico: medicos.length > 0 && semMedico > 0 };

  if (acao === 'painel'){
    const linhas = await db.query(
      `SELECT competencia, convenio,
              count(DISTINCT COALESCE(guia, 'linha-' || id))::int AS guias,
              count(*)::int AS procedimentos,
              COALESCE(sum(faturado), 0)::float8 AS faturado,
              COALESCE(sum(recebido), 0)::float8 AS recebido,
              COALESCE(sum(GREATEST(glosado, 0)), 0)::float8 AS glosado,  -- Unimed às vezes paga acima do faturado (glosa negativa): não conta como glosa
              COALESCE(sum(faturado) FILTER (WHERE situacao = 'aguardando'), 0)::float8 AS a_receber
         FROM producao WHERE prestador_id = $1 AND ($2::text IS NULL OR ($2 = '-' AND medico IS NULL) OR medico = $2)
        GROUP BY competencia, convenio
        ORDER BY competencia, convenio`,
      [prestadorId, medico]
    );
    const [sync] = await db.query(`SELECT max(quando) AS quando FROM sincronizacoes WHERE prestador_id = $1`, [prestadorId]);
    // Próximos pagamentos: lotes com valor ainda não pago (situação aguardando),
    // com a previsão do protocolo (se houver) ou a do lote.
    const proximos = await db.query(
      `SELECT x.*, COALESCE(x.previsao_protocolo, x.previsao_lote) AS previsao FROM (
         SELECT p.competencia, p.convenio, p.lote,
                count(DISTINCT COALESCE(p.guia, 'linha-' || p.id))::int AS guias,
                sum(p.faturado)::float8 AS a_receber,
                to_char(max(p.previsao_pagamento), 'YYYY-MM-DD') AS previsao_lote,
                (SELECT to_char(d.previsao_pagamento, 'YYYY-MM-DD') FROM documentos d
                  WHERE d.prestador_id = $1 AND d.categoria = 'protocolo' AND d.excluido_em IS NULL
                    AND d.numero = p.lote AND d.previsao_pagamento IS NOT NULL ORDER BY d.id DESC LIMIT 1) AS previsao_protocolo
           FROM producao p
          WHERE p.prestador_id = $1 AND p.situacao = 'aguardando' AND ($2::text IS NULL OR ($2 = '-' AND p.medico IS NULL) OR p.medico = $2)
          GROUP BY p.competencia, p.convenio, p.lote) x
        ORDER BY COALESCE(x.previsao_protocolo, x.previsao_lote) NULLS LAST, x.convenio, x.lote`,
      [prestadorId, medico]
    );
    // Painel só de alguns tipos de guia (opção painelTipos — Gustavo 10/12/2026, MARCELO RAPOSO: só honorários/GIH):
    // mesmos números por tipo, só dos tipos da opção.
    const soTipos = L.opcoesPrestador(prestador.nome).painelTipos;
    const porTipo = !soTipos ? undefined : await db.query(
      `SELECT competencia, convenio, tipo,
              count(DISTINCT COALESCE(guia, 'linha-' || id))::int AS guias,
              COALESCE(sum(faturado), 0)::float8 AS faturado,
              COALESCE(sum(recebido), 0)::float8 AS recebido,
              COALESCE(sum(GREATEST(glosado, 0)), 0)::float8 AS glosado,
              COALESCE(sum(GREATEST(glosado, 0)) FILTER (WHERE upper(status) LIKE 'ACATAD%'), 0)::float8 AS acatado,
              COALESCE(sum(faturado) FILTER (WHERE situacao = 'aguardando'), 0)::float8 AS a_receber
         FROM producao WHERE prestador_id = $1 AND ($2::text IS NULL OR ($2 = '-' AND medico IS NULL) OR medico = $2)
          AND tipo = ANY($3::text[])
        GROUP BY competencia, convenio, tipo`,
      [prestadorId, medico, soTipos]
    );
    // Por convênio e tipo de procedimento (opção painelProcedimentos — Gustavo 11/12/2026, CLINICAR): cada ATENDIMENTO
    // (convênio + carteirinha + nome do paciente + data) vai inteiro para o tipo dele (L.tipoProcedimentoGuia);
    // qtd = atendimentos, valor = faturado de todos os procedimentos do atendimento. Linha sem data = a guia.
    const regraProc = L.opcoesPrestador(prestador.nome).painelProcedimentos;
    let porProcedimento;
    if (regraProc){
      const ats = await db.query(
        `SELECT competencia, convenio, max(operadora) AS operadora, COALESCE(carteirinha, '') AS carteirinha,
                upper(trim(COALESCE(paciente, ''))) AS paciente, min(to_char(data, 'YYYY-MM-DD')) AS data,
                json_agg(json_build_object('codigo', codigo, 'valor', faturado, 'recebido', recebido, 'glosado', glosado)) AS itens
           FROM producao WHERE prestador_id = $1 AND ($2::text IS NULL OR ($2 = '-' AND medico IS NULL) OR medico = $2)
          GROUP BY competencia, convenio, COALESCE(carteirinha, ''), upper(trim(COALESCE(paciente, ''))),
                   COALESCE(to_char(data, 'YYYY-MM-DD'), 'guia-' || COALESCE(guia, 'linha-' || id))`,
        [prestadorId, medico]
      );
      const { linhas } = L.resumirAtendimentos(regraProc, ats);
      porProcedimento = { ordem: L.PROCEDIMENTOS_GUIA[regraProc].ordem, linhas };
    }
    return L.responder(res, 200, { prestador, linhas, por_tipo: porTipo, por_procedimento: porProcedimento, proximos, hoje: L.hojeBrasil(), atualizado_em: sync && sync.quando, ...infoMedico });
  }

  // Aba exclusiva "Lotes Bradesco" (só quem tem a aba: PATHOLOGY). Lotes do ano pela data de envio.
  // Pacientes de cada protocolo (Willian 22/12/2026): capa + listagem (paciente, data, procedimento, faturado,
  // recebido e data do pagamento, glosa). Lote = número do protocolo; protocolo mensal da Unimed
  // ("UNIMED MM.AAAA - ...") = atendimentos Unimed do mês. Vem do banco: o que for pago aparece sozinho.
  //   GET /api/prestador?acao=protocolo-pacientes&docs=ID,ID,...
  if (acao === 'protocolo-pacientes'){
    const ids = String(p.get('docs') || '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 300);
    if (!ids.length) return L.responder(res, 400, { erro: 'Informe os protocolos.' });
    const docs = await db.query(`SELECT id, convenio, numero, medico, competencia FROM documentos
                                  WHERE id = ANY($1::int[]) AND prestador_id = $2 AND categoria = 'protocolo' AND excluido_em IS NULL`, [ids, prestadorId]);
    const campos = `convenio, operadora, lote, paciente, guia, senha, to_char(data, 'YYYY-MM-DD') AS data, codigo, procedimento,
                    qtd::float8 AS qtd, faturado::float8 AS faturado, recebido::float8 AS recebido, glosado::float8 AS glosado,
                    to_char(data_pagamento, 'YYYY-MM-DD') AS data_pagamento, situacao, medico, motivo_glosa`;
    const pacientes = {};
    for (const d of docs){
      const um = /^UNIMED (\d{2})\.(\d{4})\b/.exec(d.numero || '');
      let linhas;
      if (um){
        linhas = await db.query(`SELECT ${campos} FROM producao
            WHERE prestador_id = $1 AND upper(convenio) LIKE 'UNIMED%' AND to_char(COALESCE(data, to_date(competencia || '-01', 'YYYY-MM-DD')), 'YYYY-MM') = $2
              AND ($3::text IS NULL OR medico = $3 OR NOT EXISTS (SELECT 1 FROM producao x WHERE x.prestador_id = $1 AND x.medico = $3))
            ORDER BY convenio, medico NULLS FIRST, data, paciente, guia`, [prestadorId, `${um[2]}-${um[1]}`, d.medico || null]);
      } else {
        linhas = await db.query(`SELECT ${campos} FROM producao WHERE prestador_id = $1 AND lote = $2
            ORDER BY convenio, medico NULLS FIRST, data, paciente, guia`, [prestadorId, String(d.numero)]);
      }
      pacientes[d.id] = linhas;
    }
    return L.responder(res, 200, { pacientes });
  }

  if (acao === 'lotes'){
    if (!L.abasExtras(prestador.nome).includes('lotes')) return L.responder(res, 404, { erro: 'Esta aba não existe para este prestador.' });
    const ano = /^\d{4}$/.test(p.get('ano') || '') ? p.get('ano') : L.hojeBrasil().slice(0, 4);
    const linhas = await db.query(
      `SELECT convenio, lote, to_char(data_lote, 'YYYY-MM-DD') AS data_lote, tipo, guia,
              faturado::float8 AS faturado, recebido::float8 AS recebido, glosado::float8 AS glosado,
              to_char(data_pagamento, 'YYYY-MM-DD') AS data_pagamento, status, situacao, motivo_glosa,
              status_inicial, to_char(data_pagamento_inicial, 'YYYY-MM-DD') AS data_pagamento_inicial,
              recurso_recursado::float8 AS recurso_recursado, recurso_acatado::float8 AS recurso_acatado,
              -- chamado aberto no Bradesco para o lote (Willian 26-27/11): nº, data e se a guia está entre as pendentes
              (SELECT json_build_object('numero', c.chamado, 'aberto_em', to_char(c.aberto_em, 'YYYY-MM-DD'), 'situacao', c.situacao,
                      'guia_pendente', jsonb_array_length(c.guias_pendentes) = 0 OR c.guias_pendentes @> jsonb_build_array(producao.guia))
                 FROM chamados c WHERE c.prestador_id = producao.prestador_id AND c.fonte = producao.fonte AND c.lote = producao.lote) AS chamado,
              to_char(COALESCE((SELECT d.previsao_pagamento FROM documentos d
                 WHERE d.prestador_id = producao.prestador_id AND d.categoria = 'protocolo' AND d.excluido_em IS NULL
                   AND d.numero = producao.lote AND d.previsao_pagamento IS NOT NULL ORDER BY d.id DESC LIMIT 1),
                 previsao_pagamento), 'YYYY-MM-DD') AS previsao
         FROM producao
        WHERE prestador_id = $1 AND convenio LIKE 'BRADESCO%'
          AND to_char(COALESCE(data_lote, to_date(competencia || '-01', 'YYYY-MM-DD')), 'YYYY') = $2
          AND ($3::text IS NULL OR ($3 = '-' AND medico IS NULL) OR medico = $3)`,
      [prestadorId, ano, medico]
    );
    const anos = (await db.query(
      `SELECT DISTINCT to_char(COALESCE(data_lote, to_date(competencia || '-01', 'YYYY-MM-DD')), 'YYYY') AS ano
         FROM producao WHERE prestador_id = $1 AND convenio LIKE 'BRADESCO%' ORDER BY 1 DESC`, [prestadorId])).map(x => x.ano);
    const { montarLotes, somarLotes } = require('./_lotes');
    const lotes = montarLotes(linhas, L.hojeBrasil());
    const [sync] = await db.query(`SELECT quando FROM sincronizacoes WHERE prestador_id = $1 AND convenio = 'BRADESCO'`, [prestadorId]);
    return L.responder(res, 200, { prestador, ano, anos, lotes, totais: somarLotes(lotes), hoje: L.hojeBrasil(),
      atualizado_em: sync && sync.quando, gerado_em: new Date().toISOString() });
  }

  // Aba "Lançamentos" (Gustavo 10/12/2026): atendimentos que o Hospital Unimed lançou para o médico em outros convênios
  // (aba LANÇAMENTOS da planilha). Só existe para quem tem lançamentos; para os outros, 404.
  if (acao === 'lancamentos'){
    const linhas = await db.query(
      `SELECT competencia, to_char(data_lancamento, 'YYYY-MM-DD') AS data_lancamento, hora, convenio, conta,
              to_char(data_entrega, 'YYYY-MM-DD') AS data_entrega, atendimento, paciente, codigo, procedimento, qtd::float8 AS qtd,
              valor_lancado::float8 AS valor_lancado, valor_pago::float8 AS valor_pago, diferenca::float8 AS diferenca,
              espelho, doc_espelho, to_char(data_pagamento, 'YYYY-MM-DD') AS data_pagamento, status, observacao,
              to_char(recurso_data, 'YYYY-MM-DD') AS recurso_data, recurso_valor_pago::float8 AS recurso_valor_pago,
              to_char(recurso_data_pagamento, 'YYYY-MM-DD') AS recurso_data_pagamento
         FROM lancamentos WHERE prestador_id = $1
        ORDER BY competencia DESC, data_lancamento, hora, paciente, id`,
      [prestadorId]
    );
    if (!linhas.length) return L.responder(res, 404, { erro: 'Esta aba não existe para este prestador.' });
    const [sync] = await db.query(`SELECT max(quando) AS quando FROM sincronizacoes WHERE prestador_id = $1`, [prestadorId]);
    return L.responder(res, 200, { prestador, linhas, atualizado_em: sync && sync.quando });
  }

  // Aba "Cirurgias" (Willian 30/12/2026; só quem tem linhas em cirurgias = NILBERTO): cirurgias dos hospitais com a
  // situação (PENDENTE DE FATURAMENTO, REPASSE, FATURADO com o status do faturamento...). Para os outros, 404.
  if (acao === 'cirurgias'){
    const linhas = await db.query(
      `SELECT to_char(data, 'YYYY-MM-DD') AS data, hora, hospital, paciente, convenio, procedimento, funcao, cirurgiao, situacao,
              status_fat, detalhe, lote, guia, faturado::float8 AS faturado, recebido::float8 AS recebido, glosado::float8 AS glosado,
              to_char(data_pagamento, 'YYYY-MM-DD') AS data_pagamento, repasse_valor::float8 AS repasse_valor, codigo, cirurgia_id, ordem
         FROM cirurgias WHERE prestador_id = $1
        ORDER BY data DESC, hora DESC NULLS LAST, paciente, cirurgia_id, ordem, id`,
      [prestadorId]
    );
    if (!linhas.length) return L.responder(res, 404, { erro: 'Esta aba não existe para este prestador.' });
    const [sync] = await db.query(`SELECT max(quando) AS quando FROM sincronizacoes WHERE prestador_id = $1`, [prestadorId]);
    return L.responder(res, 200, { prestador, linhas, atualizado_em: sync && sync.quando });
  }

  // Aba "Recursos" (Gustavo 26/11/2026; só quem tem a opção abaRecursos em PERSONALIZACAO, api/_lib.js): recursos de glosa enviados (com a data),
  // recebidos, negados, glosas acatadas e glosas em análise para recurso (STATUS ATENÇÃO). Contas em api/_lotes.js.
  if (acao === 'recursos'){
    if (!L.opcoesPrestador(prestador.nome).abaRecursos) return L.responder(res, 404, { erro: 'Esta aba não existe para este prestador.' });
    const linhas = await db.query(
      `SELECT convenio, lote, to_char(data_lote, 'YYYY-MM-DD') AS data_lote, paciente, guia, to_char(data, 'YYYY-MM-DD') AS data,
              codigo, procedimento, faturado::float8 AS faturado, recebido::float8 AS recebido, glosado::float8 AS glosado,
              to_char(data_pagamento, 'YYYY-MM-DD') AS data_pagamento, status, status_inicial, motivo_glosa, resposta_operadora, medico,
              recurso_recursado::float8 AS recurso_recursado, recurso_acatado::float8 AS recurso_acatado,
              to_char(recurso_data, 'YYYY-MM-DD') AS recurso_data, recurso_protocolo
         FROM producao
        WHERE prestador_id = $1
          AND (upper(status) LIKE 'RECURS%' OR upper(status) LIKE 'ACATAD%' OR upper(status) LIKE 'ATEN%'
               OR upper(status_inicial) LIKE '%RECURS%' OR recurso_recursado IS NOT NULL)
          AND ($2::text IS NULL OR ($2 = '-' AND medico IS NULL) OR medico = $2)
        ORDER BY convenio, data_lote, lote, guia, data, id`,
      [prestadorId, medico]
    );
    const { montarRecursos, somarRecursos } = require('./_lotes');
    const r = montarRecursos(linhas);
    const [sync] = await db.query(`SELECT max(quando) AS quando FROM sincronizacoes WHERE prestador_id = $1`, [prestadorId]);
    return L.responder(res, 200, { prestador, ...r, totais: somarRecursos(r), hoje: L.hojeBrasil(), opcoes: L.opcoesPrestador(prestador.nome),
      atualizado_em: sync && sync.quando, gerado_em: new Date().toISOString(), ...infoMedico });
  }

  const mes = p.get('mes') || '';
  if (!L.ehCompetencia(mes)) return L.responder(res, 400, { erro: 'Competência inválida.' });

  if (acao === 'faturas'){
    const convenio = p.get('convenio') || null;
    const linhas = await db.query(
      `SELECT id, convenio, operadora, lote, to_char(data_lote, 'YYYY-MM-DD') AS data_lote, tipo, paciente, carteirinha, guia, senha,
              to_char(data, 'YYYY-MM-DD') AS data, grau, codigo, procedimento, qtd::float8 AS qtd,
              faturado::float8 AS faturado, recebido::float8 AS recebido, glosado::float8 AS glosado,
              to_char(data_pagamento, 'YYYY-MM-DD') AS data_pagamento, status, situacao, motivo_glosa, medico,
              -- histórico da guia (recurso / glosa acatada) na coluna Situação — Gustavo 26/11
              status_inicial, to_char(data_pagamento_inicial, 'YYYY-MM-DD') AS data_pagamento_inicial,
              recurso_recursado::float8 AS recurso_recursado, recurso_acatado::float8 AS recurso_acatado,
              to_char(recurso_data, 'YYYY-MM-DD') AS recurso_data, recurso_protocolo, resposta_operadora, justificativa, observacao,
              -- chamado aberto no Bradesco para o lote (Willian 26-27/11): nº, data e se a guia está entre as pendentes
              (SELECT json_build_object('numero', c.chamado, 'aberto_em', to_char(c.aberto_em, 'YYYY-MM-DD'), 'situacao', c.situacao,
                      'guia_pendente', jsonb_array_length(c.guias_pendentes) = 0 OR c.guias_pendentes @> jsonb_build_array(producao.guia))
                 FROM chamados c WHERE c.prestador_id = producao.prestador_id AND c.fonte = producao.fonte AND c.lote = producao.lote) AS chamado,
              to_char(COALESCE((SELECT d.previsao_pagamento FROM documentos d
                 WHERE d.prestador_id = producao.prestador_id AND d.categoria = 'protocolo' AND d.excluido_em IS NULL
                   AND d.numero = producao.lote AND d.previsao_pagamento IS NOT NULL ORDER BY d.id DESC LIMIT 1),
                 previsao_pagamento), 'YYYY-MM-DD') AS previsao
         FROM producao
        WHERE prestador_id = $1 AND competencia = $2 AND ($3::text IS NULL OR convenio = $3)
          AND ($4::text IS NULL OR ($4 = '-' AND medico IS NULL) OR medico = $4)
        ORDER BY convenio, data_lote NULLS LAST, lote NULLS LAST, paciente, guia, id`,
      [prestadorId, mes, convenio, medico]
    );
    // CLINICAR (opção painelProcedimentos — Gustavo 11/12/2026): cada linha leva o atendimento (convênio + paciente +
    // data) e o tipo/valor certo dele, para os cartões de convênio e de procedimento de Faturas (mesma regra do Painel).
    const regraProc = L.opcoesPrestador(prestador.nome).painelProcedimentos;
    if (regraProc){
      const ats = new Map();
      for (const l of linhas){
        const k = [l.convenio, l.carteirinha || '', String(l.paciente || '').trim().toUpperCase(), l.data || `guia-${l.guia || 'linha-' + l.id}`].join('|');
        if (!ats.has(k)) ats.set(k, { id: k, competencia: mes, convenio: l.convenio, operadora: null, paciente: String(l.paciente || '').trim().toUpperCase(),
          data: l.data, itens: [] });
        const a = ats.get(k);
        if (l.operadora && (!a.operadora || String(l.operadora) > a.operadora)) a.operadora = String(l.operadora);   // = max(operadora) do Painel
        if (l.data && (!a.data || l.data < a.data)) a.data = l.data;
        a.itens.push({ codigo: l.codigo, valor: l.faturado, ref: l });
      }
      // cada parte do atendimento (PFR / PSG do mesmo dia = dois atendimentos) marca as linhas dela; os cartões usam o resumo
      // (mesmo número do Painel: uma parte pode valer 2 unidades — qtd 2 — ou dois tipos — PLESTIS + CPAP extra)
      const rp = L.resumirAtendimentos(regraProc, [...ats.values()]);
      for (const p of rp.partes) for (const it of p.itens){
        Object.assign(it.ref, { proc_at: p.id, proc_conv: p.proc_conv, proc_tipo: p.proc_tipo, proc_var: p.proc_var || null, proc_unit: p.proc_unit,
          proc_dif: p.proc_dif, proc_chaves: p.proc_chaves });
      }
      return L.responder(res, 200, { prestador, mes, linhas, por_procedimento: { ordem: L.PROCEDIMENTOS_GUIA[regraProc].ordem, linhas: rp.linhas }, ...infoMedico });
    }
    return L.responder(res, 200, { prestador, mes, linhas, ...infoMedico });
  }

  if (acao === 'resumo'){
    // painelTipos (Gustavo 10/12/2026, MARCELO RAPOSO): o Resumo (prévia do que o médico tem a receber pelo que a
    // Faturas Med fatura) conta SÓ esses tipos de guia (honorários/GIH). Sem a opção = todos os tipos.
    const soTipos = L.opcoesPrestador(prestador.nome).painelTipos || null;
    const grupos = await db.query(
      `SELECT convenio, tipo,
              count(DISTINCT COALESCE(guia, 'linha-' || id))::int AS guias,
              count(*)::int AS procedimentos,
              COALESCE(sum(faturado), 0)::float8 AS faturado,
              COALESCE(sum(recebido), 0)::float8 AS recebido,
              COALESCE(sum(GREATEST(glosado, 0)), 0)::float8 AS glosado,  -- igual ao painel: glosa negativa (Unimed) não conta
              COALESCE(sum(faturado) FILTER (WHERE situacao = 'aguardando'), 0)::float8 AS a_receber,
              bool_and(situacao <> 'aguardando') AS pago,
              -- Situação do grupo (coluna "Situação" da folha): o que já foi pago (datas)
              -- e o que está aguardando (até quando).
              count(*) FILTER (WHERE situacao <> 'aguardando')::int AS n_pagos,
              count(*) FILTER (WHERE situacao = 'aguardando')::int AS n_aguardando,
              bool_and(situacao = 'glosado') AS tudo_glosado,
              to_char(min(data_pagamento) FILTER (WHERE situacao <> 'aguardando'), 'YYYY-MM-DD') AS pago_de,
              to_char(max(data_pagamento) FILTER (WHERE situacao <> 'aguardando'), 'YYYY-MM-DD') AS data_pagamento,
              -- até quando o prestador tem para receber: a maior previsão das linhas aguardando
              -- (a do protocolo cadastrado pela equipe vale mais que a da planilha/regra)
              to_char(max(COALESCE((SELECT d.previsao_pagamento FROM documentos d
                 WHERE d.prestador_id = producao.prestador_id AND d.categoria = 'protocolo' AND d.excluido_em IS NULL
                   AND d.numero = producao.lote AND d.previsao_pagamento IS NOT NULL ORDER BY d.id DESC LIMIT 1),
                 previsao_pagamento)) FILTER (WHERE situacao = 'aguardando'), 'YYYY-MM-DD') AS previsao,
              min(to_char(data_lote, 'YYYY-MM-DD')) AS primeiro_envio,
              max(to_char(data_lote, 'YYYY-MM-DD')) AS ultimo_envio
         FROM producao WHERE prestador_id = $1 AND competencia = $2 AND ($3::text IS NULL OR ($3 = '-' AND medico IS NULL) OR medico = $3)
          AND ($4::text[] IS NULL OR tipo = ANY($4::text[]))
        GROUP BY convenio, tipo
        ORDER BY convenio, CASE tipo WHEN 'CONSULTA' THEN 1 WHEN 'SADT' THEN 2 WHEN 'HONORÁRIO' THEN 3 ELSE 4 END, tipo`,
      [prestadorId, mes, medico, soTipos]
    );
    // Mesmas somas do painel (convênio inteiro): subtotais e total da folha batem com o painel.
    const SOMAS = `count(DISTINCT COALESCE(guia, 'linha-' || id))::int AS guias,
              COALESCE(sum(faturado), 0)::float8 AS faturado,
              COALESCE(sum(recebido), 0)::float8 AS recebido,
              COALESCE(sum(GREATEST(glosado, 0)), 0)::float8 AS glosado,
              COALESCE(sum(faturado) FILTER (WHERE situacao = 'aguardando'), 0)::float8 AS a_receber`;
    const por_convenio = await db.query(
      `SELECT convenio, ${SOMAS}
         FROM producao WHERE prestador_id = $1 AND competencia = $2 AND ($3::text IS NULL OR ($3 = '-' AND medico IS NULL) OR medico = $3)
          AND ($4::text[] IS NULL OR tipo = ANY($4::text[]))
        GROUP BY convenio ORDER BY convenio`,
      [prestadorId, mes, medico, soTipos]
    );
    // Tudo junto numa clínica com médicos: também o total de cada médico.
    const por_medico = !medico && medicos.length ? await db.query(
      `SELECT COALESCE(medico, '') AS medico, ${SOMAS}
         FROM producao WHERE prestador_id = $1 AND competencia = $2 AND ($3::text[] IS NULL OR tipo = ANY($3::text[]))
        GROUP BY COALESCE(medico, '') ORDER BY COALESCE(medico, '') = '', 1`,
      [prestadorId, mes, soTipos]) : [];
    // Willian 22/12/2026: 2ª página do Resumo = cada médico separado por convênio e tipo (1ª página só o geral).
    const por_medico_conv = !medico && medicos.length ? await db.query(
      `SELECT COALESCE(medico, '') AS medico, convenio, tipo, ${SOMAS},
              count(*) FILTER (WHERE situacao <> 'aguardando')::int AS n_pagos,
              count(*) FILTER (WHERE situacao = 'aguardando')::int AS n_aguardando,
              bool_and(situacao = 'glosado') AS tudo_glosado,
              to_char(min(data_pagamento) FILTER (WHERE situacao <> 'aguardando'), 'YYYY-MM-DD') AS pago_de,
              to_char(max(data_pagamento) FILTER (WHERE situacao <> 'aguardando'), 'YYYY-MM-DD') AS data_pagamento,
              to_char(max(COALESCE((SELECT d.previsao_pagamento FROM documentos d
                 WHERE d.prestador_id = producao.prestador_id AND d.categoria = 'protocolo' AND d.excluido_em IS NULL
                   AND d.numero = producao.lote AND d.previsao_pagamento IS NOT NULL ORDER BY d.id DESC LIMIT 1),
                 previsao_pagamento)) FILTER (WHERE situacao = 'aguardando'), 'YYYY-MM-DD') AS previsao
         FROM producao WHERE prestador_id = $1 AND competencia = $2 AND ($3::text[] IS NULL OR tipo = ANY($3::text[]))
        GROUP BY COALESCE(medico, ''), convenio, tipo
        ORDER BY COALESCE(medico, '') = '', 1, convenio, CASE tipo WHEN 'CONSULTA' THEN 1 WHEN 'SADT' THEN 2 WHEN 'HONORÁRIO' THEN 3 ELSE 4 END, tipo`,
      [prestadorId, mes, soTipos]) : [];
    // Sobreposição de situação por prestador + convênio + competência (Willian 30/12/2026): NILBERTO / SulAmérica / 10-2026 = prazo vencido com
    // chamado aberto na operadora (a Área só tem o mecanismo de chamados do Bradesco; este vale só para esse caso). Todos os tipos de lote do convênio.
    const semAc = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    for (const o of SITUACOES_SOBREPOSTAS){
      if (semAc(prestador.nome) !== o.prestador || mes !== o.competencia) continue;
      grupos.forEach(g => { if (semAc(g.convenio).startsWith(o.convenio)){ g.situacao_fixa = o.texto; g.situacao_classe = 'vermelho'; } });
    }
    // Linha "REPASSE HOSPITAL" (Willian 30/12/2026, piloto NILBERTO): por competência (mês da cirurgia), as cirurgias em REPASSE com o valor
    // calculado entram como um convênio a mais (honorário/GIH), "AGUARDANDO REPASSE DO HOSPITAL", sem data prevista e sem listar pacientes.
    if (!medico){
      const [rep] = await db.query(
        `SELECT count(DISTINCT cirurgia_id)::int AS n, COALESCE(sum(repasse_valor), 0)::float8 AS valor FROM cirurgias
          WHERE prestador_id = $1 AND situacao = 'REPASSE' AND to_char(data, 'YYYY-MM') = $2`, [prestadorId, mes]);
      if (rep && rep.n > 0){
        grupos.push({ convenio: 'REPASSE HOSPITAL', tipo: 'HONORÁRIO', guias: rep.n, procedimentos: rep.n, faturado: rep.valor, recebido: 0, glosado: 0, a_receber: rep.valor,
          pago: false, n_pagos: 0, n_aguardando: rep.n, tudo_glosado: false, pago_de: null, data_pagamento: null, previsao: null, primeiro_envio: null, ultimo_envio: null,
          situacao_fixa: 'AGUARDANDO REPASSE DO HOSPITAL' });
        por_convenio.push({ convenio: 'REPASSE HOSPITAL', guias: rep.n, faturado: rep.valor, recebido: 0, glosado: 0, a_receber: rep.valor });
      }
    }
    // CLINICAR (opção painelProcedimentos — Gustavo 11/12/2026): o Resumo mensal sai por PROCEDIMENTO (mesma conta do
    // Painel e de Faturas: L.resumirAtendimentos), com a situação/previsão de pagamento de cada convênio
    // (Unimed por operadora, como na tabela de procedimentos).
    const regraProc = L.opcoesPrestador(prestador.nome).painelProcedimentos;
    let procedimentos;
    if (regraProc){
      const ats = await db.query(
        `SELECT competencia, convenio, max(operadora) AS operadora, COALESCE(carteirinha, '') AS carteirinha,
                upper(trim(COALESCE(paciente, ''))) AS paciente, min(to_char(data, 'YYYY-MM-DD')) AS data,
                json_agg(json_build_object('codigo', codigo, 'valor', faturado, 'recebido', recebido, 'glosado', glosado, 'situacao', situacao, 'data_pagamento', to_char(data_pagamento, 'YYYY-MM-DD'),
                  'previsao', to_char(COALESCE((SELECT d.previsao_pagamento FROM documentos d WHERE d.prestador_id = producao.prestador_id AND d.categoria = 'protocolo'
                     AND d.excluido_em IS NULL AND d.numero = producao.lote AND d.previsao_pagamento IS NOT NULL ORDER BY d.id DESC LIMIT 1), previsao_pagamento), 'YYYY-MM-DD'))) AS itens
           FROM producao WHERE prestador_id = $1 AND competencia = $2 AND ($3::text IS NULL OR ($3 = '-' AND medico IS NULL) OR medico = $3)
          GROUP BY competencia, convenio, COALESCE(carteirinha, ''), upper(trim(COALESCE(paciente, ''))),
                   COALESCE(to_char(data, 'YYYY-MM-DD'), 'guia-' || COALESCE(guia, 'linha-' || id))`,
        [prestadorId, mes, medico]
      );
      const sits = await db.query(
        `SELECT convenio, upper(COALESCE(operadora, '')) AS operadora,
                count(*) FILTER (WHERE situacao <> 'aguardando')::int AS n_pagos,
                count(*) FILTER (WHERE situacao = 'aguardando')::int AS n_aguardando,
                bool_and(situacao = 'glosado') AS tudo_glosado,
                to_char(min(data_pagamento) FILTER (WHERE situacao <> 'aguardando'), 'YYYY-MM-DD') AS pago_de,
                to_char(max(data_pagamento) FILTER (WHERE situacao <> 'aguardando'), 'YYYY-MM-DD') AS data_pagamento,
                to_char(max(COALESCE((SELECT d.previsao_pagamento FROM documentos d
                   WHERE d.prestador_id = producao.prestador_id AND d.categoria = 'protocolo' AND d.excluido_em IS NULL
                     AND d.numero = producao.lote AND d.previsao_pagamento IS NOT NULL ORDER BY d.id DESC LIMIT 1),
                   previsao_pagamento)) FILTER (WHERE situacao = 'aguardando'), 'YYYY-MM-DD') AS previsao
           FROM producao WHERE prestador_id = $1 AND competencia = $2 AND ($3::text IS NULL OR ($3 = '-' AND medico IS NULL) OR medico = $3)
          GROUP BY convenio, upper(COALESCE(operadora, ''))`,
        [prestadorId, mes, medico]
      );
      const situacao = {};
      for (const s of sits){
        const k = /^UNIMED/.test(s.convenio) && s.operadora ? (/MACA/.test(s.operadora.normalize('NFD').replace(/[̀-ͯ]/g, '')) ? 'UNIMED MACAÉ' : 'UNIMED INTERCÂMBIO') : s.convenio;
        const x = situacao[k] || (situacao[k] = { n_pagos: 0, n_aguardando: 0, tudo_glosado: true, pago_de: null, data_pagamento: null, previsao: null });
        x.n_pagos += s.n_pagos; x.n_aguardando += s.n_aguardando; x.tudo_glosado = x.tudo_glosado && !!s.tudo_glosado;
        if (s.pago_de && (!x.pago_de || s.pago_de < x.pago_de)) x.pago_de = s.pago_de;
        if (s.data_pagamento && (!x.data_pagamento || s.data_pagamento > x.data_pagamento)) x.data_pagamento = s.data_pagamento;
        if (s.previsao && (!x.previsao || s.previsao > x.previsao)) x.previsao = s.previsao;
      }
      const rp = L.resumirAtendimentos(regraProc, ats);
      // situação exata de cada convênio do resumo (Unimed Intercâmbio Estadual/Nacional sai das partes, não do nome da operadora)
      for (const p of rp.partes){
        const x = situacao[p.proc_conv] || (situacao[p.proc_conv] = { n_pagos: 0, n_aguardando: 0, tudo_glosado: true, pago_de: null, data_pagamento: null, previsao: null, _parte: true });
        if (!x._parte) continue;
        for (const i of p.itens){
          if (i.situacao === 'aguardando'){ x.n_aguardando++; if (i.previsao && (!x.previsao || i.previsao > x.previsao)) x.previsao = i.previsao; }
          else {
            x.n_pagos++;
            if (i.data_pagamento && (!x.pago_de || i.data_pagamento < x.pago_de)) x.pago_de = i.data_pagamento;
            if (i.data_pagamento && (!x.data_pagamento || i.data_pagamento > x.data_pagamento)) x.data_pagamento = i.data_pagamento;
          }
          if (i.situacao !== 'glosado') x.tudo_glosado = false;
        }
      }
      Object.values(situacao).forEach(x => { delete x._parte; });
      procedimentos = { ordem: L.PROCEDIMENTOS_GUIA[regraProc].ordem, linhas: rp.linhas, situacao };
    }
    // Tabela "Cirurgias do mês" no Resumo (Willian 30/12/2026, piloto NILBERTO): linhas da competência (mês da cirurgia), uma por código.
    let cirurgias_mes = null;
    if (!medico){
      const cm = await db.query(
        `SELECT to_char(data, 'YYYY-MM-DD') AS data, hora, hospital, paciente, convenio, codigo, procedimento, funcao, situacao, status_fat, detalhe,
                lote, guia, faturado::float8 AS faturado, recebido::float8 AS recebido, repasse_valor::float8 AS repasse_valor, cirurgia_id, ordem
           FROM cirurgias WHERE prestador_id = $1 AND to_char(data, 'YYYY-MM') = $2 ORDER BY data, hora NULLS LAST, cirurgia_id, ordem, id`, [prestadorId, mes]);
      if (cm.length) cirurgias_mes = cm;
    }
    return L.responder(res, 200, { prestador, mes, grupos, por_convenio, por_medico, por_medico_conv, procedimentos, cirurgias_mes, resumo_opcoes: { centralizado: !!L.opcoesPrestador(prestador.nome).resumoCentralizado, sem_nota: !!L.opcoesPrestador(prestador.nome).resumoSemNota }, gerado_em: new Date().toISOString(), ...infoMedico });
  }

  return L.responder(res, 400, { erro: 'Ação desconhecida.' });
});
