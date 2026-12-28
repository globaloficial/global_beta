const { timingSafeEqual } = require('node:crypto');
const { mensagem } = require('./global');
const { ocultarContatos } = require('./privacidade');

const guid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const codigo = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const espera = new Map();
const pedidos = new Map();

function limpar(agora) {
  for (const [id, fim] of espera) if (fim <= agora) espera.delete(id);
  for (const [id, p] of pedidos) if (p.fim <= agora) pedidos.delete(id);
}

async function publicar(d, ponte) {
  const texto = ocultarContatos(d.texto.trim());
  const { analisarConteudo } = require('../filtros/moderacao');
  const regras = analisarConteudo(texto);
  if (regras.link || regras.palavra || /[@＠]|<[:#]|https?:|www\./iu.test(texto))
    return { erro: 'Conteúdo recusado pelo Global.' };
  const apelido = 'Ilha ' + d.autor.slice(0, 8).toUpperCase();
  const m = mensagem({ id: d.autor, nome: apelido, username: 'ilha_' + d.autor.slice(0, 8) }, texto, null, ponte?.codigo);
  const resultado = await require('../chat/retransmissao').retransmitirMensagemGlobal(m, ponte);
  if (!resultado) return { erro: 'Envio recusado pela moderação.' };
  if (!resultado.ok && !resultado.atrasados) return { erro: 'Sem destinos disponíveis.' };
  return { entregas: resultado.ok, fila: resultado.atrasados || 0 };
}

async function agir(d, env) {
  if (!d || typeof d.autor !== 'string' || !guid.test(d.autor) ||
      !['entrar', 'publicar'].includes(d.acao) || d.aceito !== true ||
      Object.keys(d).some(k => !['autor','acao','aceito','ponte','texto','uid'].includes(k)))
    return { erro: 'Pedido inválido.' };
  const agora = Date.now();
  limpar(agora);
  const envio = d.acao === 'publicar';
  const chave = d.autor + ':' + d.acao;
  if (envio && (typeof d.uid !== 'string' || !guid.test(d.uid) || typeof d.texto !== 'string' ||
      !d.texto.trim() || [...d.texto].length > 200 || /[\p{Cc}\p{Cf}]/u.test(d.texto)))
    return { erro: 'Confira o texto enviado.' };
  const id = d.autor + ':' + d.uid;
  if (envio && pedidos.has(id)) return pedidos.get(id).resultado;
  if (espera.has(chave) || espera.size > 8000 || pedidos.size > 15000) return { erro: 'Aguarde antes de tentar novamente.' };
  espera.set(chave, agora + (envio ? 3000 : 1500));
  let ponte = null;
  if (d.ponte !== undefined) {
    const liberadas = (env.ILHA_PONTES || '').toUpperCase().split(',').map(x => x.trim());
    if (typeof d.ponte !== 'string' || !codigo.test(d.ponte) || !liberadas.includes(d.ponte))
      return { erro: 'Ponte indisponível.' };
    ponte = await require('../pontes').pontePorCodigo(d.ponte);
    if (!ponte || !ponte.participantes.some(p => !p.pausado && p.guildId === ponte.donoGuildId) ||
        ponte.gestao?.banidos?.includes('roblox:roblox:' + d.autor)) return { erro: 'Ponte indisponível.' };
  }
  if (await require('../../models/Bloqueio').exists({ tipo: 'usuario', id: 'roblox:' + d.autor }))
    return { erro: 'Acesso indisponível.' };
  if (!envio) return { ok: true };
  if (pedidos.has(id)) return pedidos.get(id).resultado;
  const resultado = publicar(d, ponte).catch(() => ({ erro: 'Entrega não confirmada.' }));
  pedidos.set(id, { fim: agora + 300000, resultado });
  return resultado;
}

async function rota(req, res, env = process.env) {
  function fim(status, dados) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(dados));
  }
  if (req.method !== 'POST') return fim(405, {});
  const esperado = Buffer.from(env.GLOBAL_ILHA_KEY || '');
  const recebido = Buffer.from(String(req.headers['x-ilha-perfil'] || ''));
  if (!esperado.length || recebido.length !== esperado.length || !timingSafeEqual(recebido, esperado))
    return fim(403, {});
  let body = '';
  try {
    req.setEncoding('utf8');
    for await (const bloco of req) {
      body += bloco;
      if (body.length > 2048) return fim(413, {});
    }
    const d = JSON.parse(body);
    return fim(200, await agir(d, env));
  } catch (e) {
    return fim(e instanceof SyntaxError ? 400 : 503, {});
  }
}

module.exports = { rota };
