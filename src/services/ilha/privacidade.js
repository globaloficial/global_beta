const fs = require('node:fs');
const path = require('node:path');

function validarLista(env) {
  const pasta = env.ILHA_PASTA_PRIVADA || path.resolve('.ilha-privada');
  if (!path.isAbsolute(pasta)) return 'Use um caminho absoluto para a pasta privada.';
  let arquivo;
  try {
    fs.mkdirSync(pasta, { recursive: true, mode: 0o700 });
    const diretorio = fs.lstatSync(pasta);
    if (!diretorio.isDirectory() || (diretorio.mode & 0o077)) return 'A pasta precisa ser privada (700).';
    const { O_RDONLY, O_NOFOLLOW, O_CREAT, O_NONBLOCK } = fs.constants;
    arquivo = fs.openSync(path.join(pasta, 'palavras.txt'), O_RDONLY | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0o600);
    const info = fs.fstatSync(arquivo);
    if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o077)) return 'Confira as permissões do arquivo (600).';
    if (info.size > 65536) return 'A lista excede 64 KiB.';
    const linhas = fs.readFileSync(arquivo, 'utf8').split(/\r?\n/);
    const unicas = new Set();
    let repetidas = 0;
    for (const [i, linha] of linhas.entries()) {
      const termo = linha.trim().normalize('NFC').toLowerCase();
      if (!termo) continue;
      if (!/^\p{Script=Latin}{1,40}$/u.test(termo)) return 'Confira a linha ' + (i + 1) + '. Use uma palavra por linha.';
      if (unicas.has(termo)) repetidas++;
      unicas.add(termo);
    }
    return 'palavras.txt · ' + unicas.size + ' distintas · ' + repetidas + ' repetidas. Somente validação, sem alteração do chat.';
  } catch {
    return 'Não foi possível abrir palavras.txt na pasta privada.';
  } finally {
    if (arquivo !== undefined) fs.closeSync(arquivo);
  }
}

function ocultarContatos(texto) {
  return texto
    .replace(/[\p{L}\p{M}\p{N}._%+-]*[@＠][\p{L}\p{M}\p{N}_.-]+/gu, '###')
    .replace(/[+＋]?[（(]?\p{Nd}(?:[\s()./（）–-]{0,4}\p{Nd}){6,}/gu, '###');
}

module.exports = { validarLista, ocultarContatos };
