process.env.MODO_ENVIO = 'webhook';
const { test, before } = require('node:test');
const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const assert = require('node:assert/strict');
const H = require('./harness/falsos');
const fluxer = H.criarApi();
const discord = H.criarApiDiscord();
H.instalarApi(fluxer);
H.instalarApiDiscord(discord);
const stoat = [];
global.fetch = async (url, op = {}) => {
  if (op.method === 'POST' && new URL(url).pathname.endsWith('/channels/c3/messages')) {
    stoat.push(JSON.parse(op.body));
    return Response.json({ _id: 'publico-' + stoat.length });
  }
  return Response.json({}, { status: 404 });
};
const { registrarPlataforma } = require('../src/plataformas');
registrarPlataforma(require('../src/plataformas/discord/adaptador'));
registrarPlataforma(require('../src/plataformas/stoat/adaptador'));
const { rota } = require('../src/services/ilha/publica');
const Guild = require('../src/models/Guild');
const env = { GLOBAL_ILHA_KEY: randomUUID(), ILHA_PONTES: '' };
before(async () => {
  H.popularDestinos(3);
  for (const [i, plataforma] of ['fluxer', 'discord', 'stoat'].entries())
    await Guild.updateOne({ guildId: 'g' + (i + 1) }, { $set: { plataforma, modoEnvio: 'webhook' } });
});

async function post(d, chave = env.GLOBAL_ILHA_KEY) {
  const req = Object.assign(Readable.from([JSON.stringify(d)]), { method: 'POST', headers: { 'x-ilha-perfil': chave } });
  const res = { writeHead(status) { this.status = status; }, end(b) { this.d = JSON.parse(b); } };
  await rota(req, res, env);
  return res;
}
const envio = () => ({ autor: randomUUID(), aceito: true, acao: 'publicar', uid: randomUUID(), texto: 'Boa tarde ###' });

test('a rota da ilha publicada não usa chave individual nem devolve histórico', async () => {
  const d = { acao: 'entrar', autor: randomUUID(), aceito: true };
  assert.equal((await post(d, '')).status, 403);
  assert.equal((await post(d, randomUUID())).status, 403);
  assert.deepEqual((await post(d)).d, { ok: true });
  for (const extra of [{ aceito: false }, { acao: 'ver' }, { nome: 'outro' }, { autor: '123' }, { texto: 'x'.repeat(201) }, { uid: '' }])
    assert.ok((await post({ ...envio(), ...extra })).d.erro);
  assert.equal((await post({ ...envio(), texto: 'x'.repeat(2100) })).status, 413);
});

test('entrega a Discord, Fluxer e Stoat, mantém as tags e protege a identidade', async () => {
  const d = envio();
  const r = await post(d);
  assert.equal(r.d.entregas, 3, JSON.stringify(r.d));
  assert.deepEqual((await post(d)).d, r.d);
  assert.ok((await post({ ...d, uid: randomUUID() })).d.erro);
  for (const entregas of [fluxer.copiasVivas(), discord.copiasVivas(), stoat]) {
    assert.equal(entregas.length, 1);
    const dados = JSON.stringify(entregas[0].opcoes || entregas[0]);
    assert.ok(dados.includes(d.texto));
    assert.ok(!dados.includes(d.autor));
  }
});

test('a ponte precisa estar habilitada e mantém a entrega separada do Global', async () => {
  const pontes = require('../src/services/pontes');
  const { ponte } = await pontes.criarPonte({ donoId: '234', guildId: 'g4', canalId: 'c4', plataforma: 'fluxer' });
  await pontes.entrarNaPonte(ponte.codigo, { guildId: 'g5', canalId: 'c5', plataforma: 'fluxer' });
  assert.ok((await post({ ...envio(), ponte: ponte.codigo })).d.erro);
  env.ILHA_PONTES = ponte.codigo;
  const r = await post({ ...envio(), texto: 'Só nesta ponte', ponte: ponte.codigo });
  assert.equal(r.d.entregas, 2, JSON.stringify(r.d));
  assert.equal(stoat.length, 1);
  assert.equal(discord.copiasVivas().length, 1);
  assert.equal(fluxer.copiasVivas().length, 3);
});
