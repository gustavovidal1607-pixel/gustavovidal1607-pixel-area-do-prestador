// Prestadores e acessos — só a equipe Faturas Med.
//   GET  /api/admin?acao=dados
//   POST /api/admin?acao=prestador        { nome }
//   POST /api/admin?acao=prestador-editar { id, nome?, ativo? }
//   GET  /api/admin?acao=ativos             (aba Prestadores ativos)
//   POST /api/admin?acao=acesso-enviado   { id, enviado }
//   POST /api/admin?acao=usuario          { login, nome, perfil, prestador_id?, senha }
//   POST /api/admin?acao=usuario-editar   { id, nome?, ativo?, senha?, prestador_id? }

const crypto = require('crypto');
const L = require('./_lib');

module.exports = L.rota(async (req, res) => {
  const u = await L.exigirUsuario(req, res, 'faturas');
  if (!u) return;
  const db = await L.prepararBanco();
  const acao = L.parametros(req).get('acao');

  if (req.method === 'GET' && acao === 'dados'){
    const usuarios = await db.query(
      `SELECT u.id, u.login, u.nome, u.perfil, u.prestador_id, p.nome AS prestador_nome, u.ativo, u.criado_em
         FROM usuarios u LEFT JOIN prestadores p ON p.id = u.prestador_id
        ORDER BY u.ativo DESC, u.perfil, p.nome NULLS FIRST, u.nome`
    );
    const prestadores = await db.query(
      `SELECT p.id, p.nome, p.ativo,
              (SELECT count(*)::int FROM usuarios x WHERE x.prestador_id = p.id AND x.ativo) AS usuarios,
              (SELECT count(*)::int FROM producao r WHERE r.prestador_id = p.id) AS linhas,
              EXISTS (SELECT 1 FROM lancamentos l WHERE l.prestador_id = p.id) AS tem_lancamentos,
              EXISTS (SELECT 1 FROM cirurgias c WHERE c.prestador_id = p.id) AS tem_cirurgias,
              (SELECT count(*)::int FROM documentos d WHERE d.prestador_id = p.id AND d.excluido_em IS NULL) AS documentos,
              COALESCE((SELECT json_agg(json_build_object('convenio', s.convenio, 'linhas', s.linhas, 'quando', s.quando, 'arquivo_modificado', s.arquivo_modificado) ORDER BY s.convenio)
                          FROM sincronizacoes s WHERE s.prestador_id = p.id), '[]'::json) AS sincronizacoes,
              COALESCE((SELECT json_agg(DISTINCT r.medico) FROM producao r WHERE r.prestador_id = p.id AND r.medico IS NOT NULL), '[]'::json) AS medicos
         FROM prestadores p ORDER BY p.ativo DESC, p.nome`
    );
    prestadores.forEach(p => { p.abas_extras = L.abasExtras(p.nome).concat(p.tem_lancamentos ? ['lancamentos'] : []).concat(p.tem_cirurgias ? ['cirurgias'] : []); p.opcoes = L.opcoesPrestador(p.nome); });
    return L.responder(res, 200, { prestadores, usuarios, eu: u.id, convenios_prestador: L.CONVENIOS_PRESTADOR, tipos_repasse: L.TIPOS_REPASSE });
  }

  // Aba "Prestadores ativos" (Gustavo 09/12/2026): quem já tem login ativo, quem ainda
  // falta liberar (cadastro + lista PRESTADORES do sync), último acesso e última sincronização.
  if (req.method === 'GET' && acao === 'ativos'){
    const cadastrados = await db.query(
      `SELECT p.id, p.nome, p.ativo, p.acesso_enviado_em, q.nome AS acesso_enviado_por,
              (SELECT max(s.quando) FROM sincronizacoes s WHERE s.prestador_id = p.id) AS ultima_sync,
              COALESCE((SELECT json_agg(json_build_object('login', u.login, 'nome', u.nome, 'ativo', u.ativo,
                                                          'ultimo_acesso', u.ultimo_acesso, 'total_acessos', u.total_acessos) ORDER BY u.login)
                          FROM usuarios u WHERE u.prestador_id = p.id AND u.perfil = 'prestador'), '[]'::json) AS logins
         FROM prestadores p LEFT JOIN usuarios q ON q.id = p.acesso_enviado_por`
    );
    const { lista, extras } = listaDoSync();
    const chave = n => String(n || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
    const porNome = new Map(cadastrados.map(p => [chave(p.nome), p]));
    const naLista = new Set(lista.map(chave));
    const linhas = cadastrados.map(p => ({ ...p, na_lista_sync: naLista.has(chave(p.nome)) }));
    lista.forEach(n => { if (!porNome.has(chave(n))) linhas.push({ id: null, nome: n, ativo: false, nao_cadastrado: true, ultima_sync: null, logins: [], na_lista_sync: true }); });
    linhas.forEach(p => {
      const ativos = p.logins.filter(x => x.ativo);
      p.com_acesso = !!p.id && p.ativo && ativos.length > 0;
      // grupo: 'enviado' (equipe marcou / já entrou) | 'criado' (login criado, acesso não enviado) | 'sem' (sem login ativo)
      p.grupo = !p.com_acesso ? 'sem' : p.acesso_enviado_em ? 'enviado' : 'criado';
      const datas = p.logins.map(x => x.ultimo_acesso).filter(Boolean).sort();
      p.ultimo_acesso = datas.length ? datas[datas.length - 1] : null;
      p.total_acessos = p.logins.reduce((s, x) => s + (x.total_acessos || 0), 0);
      if (extras[chave(p.nome)]) p.junto_de = extras[chave(p.nome)];
    });
    linhas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    return L.responder(res, 200, { prestadores: linhas, lista_sync: lista.length > 0 });
  }

  if (req.method !== 'POST') return L.responder(res, 405, { erro: 'Método não permitido.' });
  const corpo = await L.lerJson(req);

  // Marca/desmarca "Acesso enviado ao prestador" (grava quando e quem marcou).
  if (acao === 'acesso-enviado'){
    const id = Number(corpo.id);
    const [p] = await db.query(`SELECT id FROM prestadores WHERE id = $1`, [id]);
    if (!p) return L.responder(res, 404, { erro: 'Prestador não encontrado.' });
    if (corpo.enviado) await db.query(`UPDATE prestadores SET acesso_enviado_em = now(), acesso_enviado_por = $1 WHERE id = $2`, [u.id, id]);
    else await db.query(`UPDATE prestadores SET acesso_enviado_em = NULL, acesso_enviado_por = NULL WHERE id = $1`, [id]);
    return L.responder(res, 200, { ok: true });
  }

  if (acao === 'prestador'){
    const nome = nomePrestador(corpo.nome);
    if (!nome) return L.responder(res, 400, { erro: 'Digite o nome do prestador.' });
    const [existe] = await db.query(`SELECT id FROM prestadores WHERE upper(nome) = $1`, [nome]);
    if (existe) return L.responder(res, 409, { erro: 'Já existe um prestador com esse nome.' });
    const [p] = await db.query(`INSERT INTO prestadores (nome) VALUES ($1) RETURNING id`, [nome]);
    return L.responder(res, 201, { ok: true, id: p.id });
  }

  if (acao === 'prestador-editar'){
    const id = Number(corpo.id);
    const [p] = await db.query(`SELECT * FROM prestadores WHERE id = $1`, [id]);
    if (!p) return L.responder(res, 404, { erro: 'Prestador não encontrado.' });
    const nome = corpo.nome !== undefined ? nomePrestador(corpo.nome) : p.nome;
    if (!nome) return L.responder(res, 400, { erro: 'Digite o nome do prestador.' });
    const [outro] = await db.query(`SELECT id FROM prestadores WHERE upper(nome) = $1 AND id <> $2`, [nome, id]);
    if (outro) return L.responder(res, 409, { erro: 'Já existe um prestador com esse nome.' });
    const ativo = corpo.ativo !== undefined ? !!corpo.ativo : p.ativo;
    await db.query(`UPDATE prestadores SET nome = $1, ativo = $2 WHERE id = $3`, [nome, ativo, id]);
    if (!ativo) await db.query(`DELETE FROM sessoes WHERE usuario_id IN (SELECT id FROM usuarios WHERE prestador_id = $1)`, [id]);
    return L.responder(res, 200, { ok: true });
  }

  if (acao === 'usuario'){
    const login = L.normalizarLogin(corpo.login);
    const nome = String(corpo.nome || '').trim().slice(0, 120);
    const perfil = corpo.perfil === 'faturas' ? 'faturas' : 'prestador';
    const senha = String(corpo.senha || '');
    if (!login || login.length < 3) return L.responder(res, 400, { erro: 'O usuário precisa de pelo menos 3 letras ou números (sem espaço).' });
    if (!nome) return L.responder(res, 400, { erro: 'Digite o nome da pessoa.' });
    if (senha.length < 6) return L.responder(res, 400, { erro: 'A senha precisa ter pelo menos 6 caracteres.' });
    let prestadorId = null;
    if (perfil === 'prestador'){
      prestadorId = Number(corpo.prestador_id);
      const [p] = await db.query(`SELECT id FROM prestadores WHERE id = $1 AND ativo`, [prestadorId]);
      if (!p) return L.responder(res, 400, { erro: 'Escolha o prestador desse acesso.' });
    }
    const [existe] = await db.query(`SELECT id FROM usuarios WHERE login = $1`, [login]);
    if (existe) return L.responder(res, 409, { erro: `O usuário "${login}" já existe. Escolha outro.` });
    const salt = crypto.randomBytes(16).toString('hex');
    await db.query(
      `INSERT INTO usuarios (login, nome, perfil, prestador_id, salt, hash) VALUES ($1, $2, $3, $4, $5, $6)`,
      [login, nome, perfil, prestadorId, salt, await L.hashSenha(senha, salt)]
    );
    return L.responder(res, 201, { ok: true, login });
  }

  if (acao === 'usuario-editar'){
    const id = Number(corpo.id);
    const [alvo] = await db.query(`SELECT * FROM usuarios WHERE id = $1`, [id]);
    if (!alvo) return L.responder(res, 404, { erro: 'Usuário não encontrado.' });
    if (corpo.ativo === false && alvo.id === u.id) return L.responder(res, 400, { erro: 'Você não pode desativar o seu próprio acesso.' });

    const nome = corpo.nome !== undefined ? String(corpo.nome).trim().slice(0, 120) : alvo.nome;
    if (!nome) return L.responder(res, 400, { erro: 'Digite o nome da pessoa.' });
    const novaSenha = corpo.senha !== undefined && corpo.senha !== '' ? String(corpo.senha) : null;
    if (novaSenha !== null && novaSenha.length < 6) return L.responder(res, 400, { erro: 'A senha precisa ter pelo menos 6 caracteres.' });
    const ativo = corpo.ativo !== undefined ? !!corpo.ativo : alvo.ativo;
    let prestadorId = alvo.prestador_id;
    if (alvo.perfil === 'prestador' && corpo.prestador_id !== undefined){
      prestadorId = Number(corpo.prestador_id);
      const [p] = await db.query(`SELECT id FROM prestadores WHERE id = $1`, [prestadorId]);
      if (!p) return L.responder(res, 400, { erro: 'Prestador não encontrado.' });
    }
    await db.query(`UPDATE usuarios SET nome = $1, ativo = $2, prestador_id = $3 WHERE id = $4`, [nome, ativo, prestadorId, id]);

    if (novaSenha !== null){
      const salt = crypto.randomBytes(16).toString('hex');
      await db.query(`UPDATE usuarios SET salt = $1, hash = $2 WHERE id = $3`, [salt, await L.hashSenha(novaSenha, salt), id]);
      await db.query(`DELETE FROM tentativas_login WHERE login = $1`, [alvo.login]);
    }
    // Senha trocada, desativado ou mudou de prestador: derruba as sessões abertas.
    if (!ativo || prestadorId !== alvo.prestador_id || (novaSenha !== null && id !== u.id)){
      await db.query(`DELETE FROM sessoes WHERE usuario_id = $1`, [id]);
    }
    return L.responder(res, 200, { ok: true });
  }

  return L.responder(res, 400, { erro: 'Ação desconhecida.' });
});

// Lista PRESTADORES e pastas extras (PASTAS_EXTRAS) do sync/sincronizar.py: é a lista
// de quem a equipe sincroniza. Pastas extras são médicos que entram dentro de outro
// prestador (ex.: CARLA MARCELI na PATHOLOGY). Sem o arquivo: listas vazias.
function listaDoSync(){
  try {
    const fonte = require('fs').readFileSync(require('path').join(__dirname, '..', 'sync', 'sincronizar.py'), 'utf8');
    const bloco = (fonte.match(/^PRESTADORES\s*=\s*\[([\s\S]*?)^\]/m) || [])[1] || '';
    const lista = [...bloco.replace(/#.*$/gm, '').matchAll(/"([^"]+)"/g)].map(m => m[1]);
    const extras = {};
    const ex = (fonte.match(/^PASTAS_EXTRAS\s*=\s*\{([\s\S]*?)^\}/m) || [])[1] || '';
    ex.replace(/#.*$/gm, '').split(/\n(?=\s{4}")/).forEach(trecho => {
      const dono = trecho.match(/^\s*"([^"]+)"\s*:\s*\{/);
      if (!dono) return;
      [...trecho.slice(dono[0].length).matchAll(/"([^"]+)"\s*:/g)].forEach(m => {
        extras[m[1].normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim()] = dono[1];
      });
    });
    return { lista, extras };
  } catch { return { lista: [], extras: {} }; }
}

// Nome do prestador como nas pastas das planilhas: maiúsculas, um espaço.
function nomePrestador(v){
  return String(v || '').trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 120);
}
