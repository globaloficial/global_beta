const { ocultarContatos } = require('./privacidade');
const { randomUUID, randomBytes } = require('node:crypto');
const { vinculo } = require('./conta');
const redes = { discord: 'Discord', fluxer: 'Fluxer', stoat: 'Stoat', roblox: 'Roblox' };
const invalido = { erro: 'Vincule novamente sua conta na dashboard.' };

function mensagem(conta, texto, pai, sala) {
  const origem = 'roblox:' + conta.id;
  const canal = 'ilha:' + (sala || 'global');
  return {
    id: 'RB' + randomBytes(12).toString('hex').toUpperCase(),
    plataforma: 'roblox',
    guild: { id: 'roblox:ilha', name: 'Ilha Global' },
    guildId: 'roblox:ilha',
    channel: { id: canal, name: 'Ilha Global' },
    author: {
      id: origem, username: conta.username, globalName: conta.nome,
      displayAvatarURL: () => conta.avatar || null
    },
    content: ocultarContatos(texto),
    attachments: new Map(),
    ...(pai && { messageReference: { messageId: pai } })
  };
}

async function destino(codigo, perfil, buscar) {
  if (codigo == null) return null;
  if (typeof codigo !== 'string' || !/^[a-z0-9]{4}-?[a-z0-9]{4}$/i.test(codigo)) return false;
  const ponte = await buscar(codigo);
  if (!ponte) return false;
  const origem = ponte.participantes.find(p => p.guildId === ponte.donoGuildId);
  if (!origem || perfil.ids[origem.plataforma || 'fluxer'] !== ponte.donoId || origem.pausado) return false;
  if (ponte.gestao?.banidos?.some(chave => Object.entries(perfil.ids).some(([p, id]) => chave === p + ':' + id))) return false;
  return ponte;
}

function item(m, conta) {
  const minha = m.plataforma === 'roblox' && m.usuario.id === 'roblox:' + conta.id;
  return {
    id: m._id, minha, origem: redes[m.plataforma], nome: m.usuario.nome,
    username: m.usuario.username, texto: [ocultarContatos(String(m.texto || '')).slice(0, 900), ...(m.midias || [])].filter(Boolean).join(' '),
    pai: ''
  };
}

async function historico(ponteId, conta) {
  const Painel = require('../../models/MensagemPainel');
  const itens = await Painel.find({
    ponteId, em: { $gt: new Date(Date.now() - 3600000) },
    plataforma: { $in: Object.keys(redes) }
  }).select('_id plataforma usuario.nome usuario.id usuario.username texto midias').sort({ em: -1, _id: -1 }).limit(25).lean();
  if (!itens.length) return [];
  const ids = itens.map(m => m._id);
  const grupos = await require('../../models/MensagemGlobal')
    .find({ ponteId, grupoId: { $in: ids }, msgId: { $nin: ids } }).distinct('grupoId');
  const entregues = new Set(grupos);
  return itens.reverse().filter(m => entregues.has(m._id)).map(m => item(m, conta));
}

async function enviar(conta, d, ponte, itens) {
  if (typeof d.texto !== 'string' || !d.texto.trim() || [...d.texto].length > 300 ||
      /[\p{Cc}\p{Cf}]|<[@#:]|@everyone|@here|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/iu.test(d.texto) || d.foto) {
    return { erro: 'Confira a mensagem. Use até 300 caracteres de texto.' };
  }
  if (d.pai && !itens.some(m => m.id === d.pai)) return { erro: 'Essa mensagem saiu da conversa.' };
  const m = mensagem(conta, d.texto.trim(), d.pai, ponte?.codigo);
  const entrega = await require('../chat/retransmissao').retransmitirMensagemGlobal(m, ponte);
  if (!entrega) return { erro: 'Mensagem recusada pela moderação do Global.' };
  if (!entrega.ok && !entrega.atrasados) return { erro: 'Nenhum destino recebeu a mensagem.' };
  return { aviso: entrega.ok ? 'Entregue em ' + entrega.ok + ' servidor(es).' : 'Na fila do Global.' };
}

async function agir(s, d) {
  const perfil = await vinculo(s.conta.id);
  if (!perfil || perfil.titular !== s.dono || !s.ativa) return invalido;
  const bloqueios = require('../../models/Bloqueio');
  const ids = ['roblox:' + s.conta.id, ...Object.values(perfil.ids)];
  if (await bloqueios.exists({ tipo: 'usuario', id: { $in: ids } })) return { erro: 'Conta bloqueada.' };
  const ponte = await destino(d.ponte, perfil, require('../pontes').pontePorCodigo);
  if (ponte === false) return { erro: 'Confira o código e a conta dona da ponte.' };
  const ponteId = ponte?.codigo || null;
  let itens = await historico(ponteId, s.conta);
  let resultado;
  if (d.acao === 'enviar' || d.acao === 'apagar') {
    if (!s.ativa || typeof d.uid !== 'string' || !/^[a-f0-9-]{36}$/i.test(d.uid)) return { erro: 'Pedido inválido.' };
    const chave = [ponteId, d.acao, d.uid].join(':');
    resultado = s.resultados.get(chave);
    if (!resultado) {
      if (d.acao === 'enviar') {
        resultado = await enviar(s.conta, d, ponte, itens);
      } else {
        if (!itens.some(m => m.minha && m.id === d.id)) return { erro: 'Essa mensagem não é sua.' };
        await require('../chat/retransmissao').aguardarRegistro(d.id);
        await require('../chat/sincronizacao').apagarCopiasDoGrupo(d.id);
        resultado = { aviso: 'Mensagem removida.' };
      }
      s.resultados.set(chave, resultado);
    }
    if (resultado.erro) return resultado;
    itens = await historico(ponteId, s.conta);
  } else if (d.acao !== 'ver') return { erro: 'Ação inválida.' };
  return {
    ...resultado, itens, direto: true, ponte: ponteId, redes: {}, webhook: true,
    badges: perfil.badges, destaque: perfil.destaque
  };
}

function parear(conta, dono) {
  const chave = randomUUID();
  return { conta, dono, chave, resultados: new Map(), ativa: true };
}

module.exports = { agir, parear, destino, item, mensagem };
