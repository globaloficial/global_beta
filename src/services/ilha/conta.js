const { randomBytes, createHash } = require('node:crypto');
const { DASH_SITE } = require('../suporte/config');
const { ErroPainel } = require('../dashboard/erros');

const api = 'https://apis.roblox.com/oauth/v1/';
const redirect_uri = DASH_SITE + '/api/dash/perfil/roblox/callback';
const pendentes = new Map();
const contas = () => require('../../models/ContaRoblox');
const titular = u => u.plataforma + ':' + u.id;
const titulares = u => Object.entries(u.ids).map(([rede, id]) => rede + ':' + id);
const segredo = () => randomBytes(32).toString('base64url');

function iniciar(u, sid, env = process.env) {
  const { ROBLOX_CLIENT_ID: client_id, ROBLOX_CLIENT_SECRET } = env;
  if (!sid || !client_id || !ROBLOX_CLIENT_SECRET) throw new ErroPainel(503, 'Vínculo do Roblox ainda não configurado.');
  const agora = Date.now();
  for (const [id, pedido] of pendentes) {
    if (pedido.ate <= agora || pedido.sid === sid) pendentes.delete(id);
  }
  const state = segredo();
  const verifier = segredo();
  pendentes.set(state, { sid, titular: titular(u), verifier, ate: agora + 300000 });
  const params = new URLSearchParams({
    client_id, redirect_uri, state, scope: 'openid profile', response_type: 'code',
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url')
  });
  return { url: api + 'authorize?' + params };
}

async function concluir(u, sid, params, http = fetch, env = process.env, modelo = contas) {
  const state = params.get('state');
  const pedido = pendentes.get(state);
  if (!sid || !pedido || pedido.sid !== sid || pedido.titular !== titular(u)) return false;
  pendentes.delete(state);
  const code = params.get('code');
  if (!code || params.has('error') || pedido.ate <= Date.now()) return false;
  const opcoes = Object.freeze({ redirect: 'error', signal: AbortSignal.timeout(9000) });
  const troca = await http(api + 'token', {
    ...opcoes, method: 'POST',
    body: new URLSearchParams({
      code, redirect_uri, grant_type: 'authorization_code', code_verifier: pedido.verifier,
      client_id: env.ROBLOX_CLIENT_ID, client_secret: env.ROBLOX_CLIENT_SECRET
    })
  });
  if (!troca.ok) return false;
  const { access_token } = JSON.parse(await troca.text());
  if (!access_token) return false;
  const perfil = await http(api + 'userinfo', { ...opcoes, headers: { Authorization: 'Bearer ' + access_token } });
  if (!perfil.ok) return false;
  const { sub, preferred_username: username, nickname, picture } = JSON.parse(await perfil.text());
  if (!sub || !/^[1-9]\d{0,15}$/.test(sub) || !/^[A-Za-z0-9_]{3,20}$/.test(username || '')) return false;
  const avatar = /^https:\/\/[\w-]+\.rbxcdn\.com\//i.test(picture) ? picture : '';
  const colecao = modelo();
  if (await colecao.exists({ titular: { $in: titulares(u) } })) return false;
  await colecao.create({ _id: String(sub), titular: pedido.titular, username, nome: nickname || username, avatar });
  return true;
}

async function buscar(u) {
  const r = await contas().findOne({ titular: { $in: titulares(u) } }).lean();
  if (!r) return null;
  return { id: r._id, plataforma: 'roblox', nome: r.nome, username: r.username, avatar: r.avatar };
}

async function remover(u, sid) {
  for (const [id, pedido] of pendentes) if (pedido.sid === sid) pendentes.delete(id);
  await contas().deleteOne({ titular: { $in: titulares(u) } });
  return { ok: true };
}

async function vinculo(id) {
  const r = await contas().findOne({ _id: String(id) }).lean();
  if (!r) return null;
  const [plataforma, userId] = r.titular.split(':');
  const painel = require('../dashboard/contas');
  const u = await painel.carregar({ plataforma, id: userId });
  const visual = await painel.perfil(plataforma, userId, u.conta, u.vinculo);
  const destaque = visual.selectedBadge || visual.badges[0];
  const icone = b => visual.definicoes.find(d => d.id === b)?.icone || b;
  return { ids: u.ids, titular: r.titular, badges: visual.badges.map(icone), destaque: icone(destaque) || '' };
}

module.exports = { iniciar, concluir, buscar, remover, vinculo };
