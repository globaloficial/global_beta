const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { comando } = require('../src/services/ilha');
const { mensagem, item } = require('../src/services/ilha/global');
const { ocultarContatos } = require('../src/services/ilha/privacidade');

test('a validação local conserva o arquivo e não devolve termos nem caminhos', t => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'ilha-'));
  t.after(() => fs.rmSync(pasta, { force: true, recursive: true }));
  const arquivo = path.join(pasta, 'palavras.txt');
  const validar = () => comando('ilha palavras', { ILHA_PASTA_PRIVADA: pasta });
  assert.match(validar(), /0 distintas/);
  assert.equal(fs.statSync(arquivo).mode & 0o777, 0o600);
  const termos = 'AçãO\r\nac\u0327a\u0303o\n\n';
  fs.writeFileSync(arquivo, termos);
  assert.match(validar(), /1 distintas · 1 repetidas/);
  assert.equal(validar().includes(pasta), false);
  assert.equal(fs.readFileSync(arquivo, 'utf8'), termos);
  fs.appendFileSync(arquivo, 'contato@exemplo.test');
  assert.match(validar(), /linha 4/);
  assert.doesNotMatch(validar(), /contato|exemplo/);
  fs.chmodSync(arquivo, 0o644);
  assert.match(validar(), /600/);
  fs.unlinkSync(arquivo);
  fs.symlinkSync(path.join(pasta, 'outro'), arquivo);
  assert.match(validar(), /possível abrir/);
  assert.ok(!fs.existsSync(path.join(pasta, 'outro')));
});

test('contatos são ocultados e as tags existentes são preservadas nas duas direções', () => {
  const entrada = 'Oi ###, teste@exemplo.test ou (11) 99999-0000 e @perfil';
  const esperado = 'Oi ###, ### ou ### e ###';
  const conta = { id: '123' };
  assert.equal(mensagem(conta, entrada, null, null).content, esperado);
  assert.equal(item({ texto: entrada, plataforma: 'discord', usuario: {} }, conta).texto, esperado);
  assert.equal(ocultarContatos('Partida às 18h ###'), 'Partida às 18h ###');
  assert.equal(ocultarContatos('＋５５ １１ ９９９９９ ００００'), '###');
});
