const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

process.env.MODO_ENVIO = 'webhook';
const H = require('./harness/falsos');
const api = H.criarApi();
H.instalarApi(api);
H.popularDestinos(2);
const contas = require('../src/services/ilha/conta');
const ilha = require('../src/services/ilha/global');
const { retransmitirMensagemGlobal } = require('../src/services/chat/retransmissao');
const conta = { id: '123123', nome: 'Nome da ilha', username: 'usuario_1', avatar: 'https://tr.rbxcdn.com/avatar.png' };
const u = { plataforma: 'discord', id: '123', ids: { discord: '123', fluxer: '234' } };

test('o vínculo usa a mesma sessão e só consome o retorno uma vez', async () => {
  const env = { ROBLOX_CLIENT_ID: 'id', ROBLOX_CLIENT_SECRET: randomUUID() };
  const params = new URL(contas.iniciar(u, 'sessao', env).url).searchParams;
  assert.equal(params.get('scope'), 'openid profile');
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal(params.has('client_secret'), false);
  params.set('code', randomUUID());
  const novos = [];
  const modelo = () => ({ exists: async () => false, create: async c => novos.push(c) });
  const http = async (url, op) => {
    if (url.endsWith('/token')) {
      assert.equal(op.body.get('redirect_uri'), params.get('redirect_uri'));
      return Response.json({ access_token: 'acesso' });
    }
    assert.equal(op.headers.Authorization, 'Bearer acesso');
    return Response.json({ sub: conta.id, nickname: conta.nome, preferred_username: conta.username, picture: conta.avatar });
  };
  assert.equal(await contas.concluir(u, 'outra', params, http, env, modelo), false);
  assert.equal(await contas.concluir(u, 'sessao', params, http, env, modelo), true);
  assert.equal(await contas.concluir(u, 'sessao', params, http, env, modelo), false);
  assert.deepEqual(novos, [{ _id: conta.id, titular: 'discord:123', nome: conta.nome, username: conta.username, avatar: conta.avatar }]);
});

test('a ponte exige titular, plataforma e código válidos', async () => {
  const p = { codigo: 'ABCD-EFGH', donoGuildId: 'g1', donoId: '123', participantes: [{ guildId: 'g1', plataforma: 'discord' }] };
  const buscar = async () => p;
  assert.equal(await ilha.destino(null, u, buscar), null);
  assert.equal(await ilha.destino('abc', u, buscar), false);
  assert.equal(await ilha.destino(p.codigo, u, buscar), p);
  assert.equal(await ilha.destino(p.codigo, { ids: { fluxer: '123' } }, buscar), false);
  p.participantes[0].pausado = true;
  assert.equal(await ilha.destino(p.codigo, u, buscar), false);
});

test('o Global recebe a mensagem do Studio e usa o formato dos webhooks nas cópias', async () => {
  const mensagem = ilha.mensagem(conta, 'Boa tarde na ilha', null, null);
  const resultado = await retransmitirMensagemGlobal(mensagem);
  assert.equal(resultado.ok, 2);
  const copias = api.copiasVivas().filter(c => c.webhookId);
  assert.equal(copias.length, 2);
  for (const c of copias) {
    assert.equal(c.opcoes.username, '[Roblox] Nome da ilha (usuario_1)');
    assert.match(c.opcoes.content, /^Boa tarde na ilha/);
    assert.deepEqual(c.opcoes.allowedMentions, { parse: [] });
  }
  const m = H.dados.get('MensagemPainel').find(m => m._id === mensagem.id);
  assert.ok(ilha.item(m, conta).minha);
  assert.equal(ilha.item(m, { id: '456' }).minha, false);
  assert.equal(JSON.stringify(ilha.item(m, conta)).includes(conta.id), false);
});

test('o Studio recebe o histórico das redes sem cruzar pontes e só apaga as próprias mensagens', async () => {
  H.dados.set('ContaRoblox', [{ _id: conta.id, titular: 'discord:123' }]);
  const perfil = await contas.vinculo(conta.id);
  const s = ilha.parear(conta, perfil.titular);
  const origem = H.mensagemDe({ guildIdx: 1, conteudo: 'Recado do servidor' });
  await retransmitirMensagemGlobal(origem);
  const chegada = await ilha.agir(s, { acao: 'ver' });
  assert.ok(chegada.itens.some(x => x.id === origem.id && !x.minha));
  assert.ok((await ilha.agir(s, { acao: 'apagar', id: origem.id, uid: randomUUID() })).erro);
  const envio = { acao: 'enviar', uid: randomUUID(), texto: 'Resposta da ilha', pai: origem.id };
  const resultado = await ilha.agir(s, envio);
  assert.ok(resultado.aviso, resultado.erro);
  const resposta = resultado.itens.find(m => m.texto === envio.texto);
  const repetido = await ilha.agir(s, envio);
  assert.equal(repetido.itens.filter(m => m.texto === envio.texto).length, 1);
  assert.ok((await ilha.agir(s, { ...envio, ponte: 'WXYZ-7899' })).erro);
  const fim = await ilha.agir(s, { acao: 'apagar', id: resposta.id, uid: randomUUID() });
  assert.ok(!fim.itens.some(m => m.id === resposta.id));
  H.dados.set('ContaRoblox', []);
  assert.ok((await ilha.agir(s, { acao: 'ver' })).erro);
});

test('uma ponte criada pelo bot usa o mesmo código no Studio e mantém o Global separado', async () => {
  const pontes = require('../src/services/pontes');
  H.dados.set('ContaRoblox', [{ _id: conta.id, titular: 'fluxer:234' }]);
  const { ponte } = await pontes.criarPonte({ donoId: '234', guildId: 'g4', canalId: 'c4', plataforma: 'fluxer' });
  await pontes.entrarNaPonte(ponte.codigo, { guildId: 'g5', canalId: 'c5', plataforma: 'fluxer' });
  const s = ilha.parear(conta, 'fluxer:234');
  const pedido = { acao: 'enviar', uid: randomUUID(), ponte: ponte.codigo.toLowerCase(), texto: 'Recado só da ponte' };
  const resultado = await ilha.agir(s, pedido);
  assert.equal(resultado.ponte, ponte.codigo, resultado.erro);
  assert.equal(resultado.itens.length, 1);
  assert.equal(resultado.itens[0].texto, pedido.texto);
  const outra = await ilha.agir(s, { acao: 'ver' });
  assert.ok(!outra.itens.some(m => m.texto === pedido.texto));
  const canais = H.dados.get('MensagemGlobal').filter(m => m.ponteId === ponte.codigo && m.msgId !== m.grupoId);
  assert.deepEqual(canais.map(m => m.canalId).sort(), ['c4', 'c5']);
});

test('a chave da dashboard só conecta a conta vinculada, com autorização e uma única vez', async () => {
  const { Readable } = require('node:stream');
  const { abrir, rota, comando } = require('../src/services/ilha');
  const original = process.env.ILHA_STUDIO_USUARIO;
  const chamar = async (chave, pedido) => {
    const req = Object.assign(Readable.from([JSON.stringify(pedido)]), { method: 'POST', headers: { 'x-ilha': chave } });
    const res = { writeHead(status) { this.status = status; }, end(body) { this.dados = JSON.parse(body); } };
    await rota(req, res);
    return res;
  };
  try {
    process.env.ILHA_STUDIO_USUARIO = conta.username;
    H.dados.set('ContaRoblox', [{ _id: conta.id, titular: 'discord:123' }]);
    const { chave } = await abrir(conta, u);
    const pedido = { acao: 'ver', autorizado: true, solo: true, jogador: conta.id };
    assert.equal((await chamar(chave, { ...pedido, autorizado: false })).status, 403);
    await new Promise(r => setTimeout(r, 320));
    assert.equal((await chamar(chave, { ...pedido, jogador: '321' })).status, 403);
    await new Promise(r => setTimeout(r, 320));
    const r = await chamar(chave, pedido);
    assert.equal(r.status, 200);
    assert.equal(r.dados.direto, true);
    assert.notEqual(chave, r.dados.sessao);
    assert.equal((await chamar(chave, pedido)).status, 403);
    await new Promise(r => setTimeout(r, 320));
    const leitura = await chamar(r.dados.sessao, { ...pedido, solo: false });
    assert.equal(leitura.status, 200);
    assert.ok(Array.isArray(leitura.dados.itens));
    assert.equal(leitura.dados.sessao, undefined);
  } finally {
    comando('ilha parar');
    if (original === undefined) delete process.env.ILHA_STUDIO_USUARIO;
    else process.env.ILHA_STUDIO_USUARIO = original;
  }
});

test('o endpoint do jogo entrega só badges, sem IDs nem permissões administrativas', async () => {
  const { perfil } = require('../src/services/ilha');
  const original = process.env.GLOBAL_ILHA_KEY;
  H.dados.set('ContaRoblox', [{ _id: conta.id, titular: 'fluxer:234' }]);
  H.dados.set('User', [{ userId: '234', badges: ['verified', 'partner'], selectedBadge: 'partner' }]);
  const res = { writeHead(status) { this.status = status; }, end(body) { this.dados = JSON.parse(body); } };
  try {
    process.env.GLOBAL_ILHA_KEY = randomUUID();
    await perfil({ headers: {} }, res, conta.id);
    assert.equal(res.status, 403);
    await perfil({ headers: { 'x-ilha-perfil': process.env.GLOBAL_ILHA_KEY } }, res, conta.id);
    assert.equal(res.status, 200);
    assert.deepEqual(res.dados, { badges: ['verified', 'partner'], destaque: 'partner' });
  } finally {
    if (original === undefined) delete process.env.GLOBAL_ILHA_KEY;
    else process.env.GLOBAL_ILHA_KEY = original;
  }
});
