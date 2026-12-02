import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const RELEASE_PATH = "docs/evidencias/RB-076/release-mvp.json";
const INVENTARIO_PATH = "docs/evidencias/RB-076/inventario-pacote.csv";
const MANIFESTO_PATH = "docs/evidencias/RB-076/manifesto.json";
const ENTREGA_PATH = "docs/entregas/RB-076.md";

function sha256File(filePath) {
  const buffer = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function coletarArquivosPacote(escopo) {
  const encontrados = new Set();

  for (const arq of escopo.arquivos_raiz || []) {
    if (fs.existsSync(arq) && fs.statSync(arq).isFile()) {
      encontrados.add(arq.replace(/\\/g, "/"));
    }
  }

  function percorrerDir(dirAtual) {
    if (!fs.existsSync(dirAtual)) return;
    for (const item of fs.readdirSync(dirAtual, { withFileTypes: true })) {
      const caminhoCompleto = path.join(dirAtual, item.name);
      const normalizado = caminhoCompleto.replace(/\\/g, "/");
      if (normalizado.startsWith("docs/evidencias/RB-076")) continue;
      if (item.isDirectory()) {
        percorrerDir(caminhoCompleto);
      } else if (item.isFile()) {
        encontrados.add(normalizado);
      }
    }
  }

  for (const dir of escopo.diretorios_base || []) {
    percorrerDir(dir);
  }

  return Array.from(encontrados).sort();
}

function main() {
  const erros = [];

  if (!fs.existsSync(RELEASE_PATH)) {
    console.error(`[ERRO] Arquivo de configuração ausente: ${RELEASE_PATH}`);
    process.exit(1);
  }

  let release;
  try {
    release = JSON.parse(fs.readFileSync(RELEASE_PATH, "utf-8"));
  } catch (err) {
    console.error(`[ERRO] JSON inválido em ${RELEASE_PATH}: ${err.message}`);
    process.exit(1);
  }

  if (release.id !== "RB-076" || release.status !== "congelada") {
    erros.push("Metadados de congelamento inválidos em release-mvp.json (esperado id='RB-076' e status='congelada').");
  }

  const arquivosPacote = coletarArquivosPacote(release.escopo_pacote || {});
  if (arquivosPacote.length === 0) {
    erros.push("Nenhum arquivo encontrado no escopo do pacote MVP.");
  }

  const modoFreeze = process.argv.includes("--freeze");

  if (modoFreeze) {
    const linhasCsv = ["caminho,tamanho_bytes,sha256"];
    const hashesPacote = {};

    for (const arq of arquivosPacote) {
      const stats = fs.statSync(arq);
      const hash = sha256File(arq);
      linhasCsv.push(`${arq},${stats.size},${hash}`);
      hashesPacote[arq] = hash;
    }

    fs.writeFileSync(INVENTARIO_PATH, linhasCsv.join("\n") + "\n", "utf-8");

    const manifesto = {
      tarefa: "RB-076",
      versao_mvp: release.versao_mvp,
      data_congelamento: release.data_congelamento,
      total_arquivos_pacote: arquivosPacote.length,
      hashes_controle: {
        [RELEASE_PATH]: sha256File(RELEASE_PATH),
        [INVENTARIO_PATH]: sha256File(INVENTARIO_PATH),
      },
      pacote: hashesPacote,
    };

    fs.writeFileSync(MANIFESTO_PATH, JSON.stringify(manifesto, null, 2) + "\n", "utf-8");
    console.log(`[INFO] Pacote MVP congelado com ${arquivosPacote.length} arquivos inventariados.`);
  }

  for (const obrigatorio of [INVENTARIO_PATH, MANIFESTO_PATH, ENTREGA_PATH]) {
    if (!fs.existsSync(obrigatorio)) {
      erros.push(`Arquivo obrigatório ausente: ${obrigatorio}`);
    }
  }

  if (erros.length > 0) {
    erros.forEach((e) => console.error(`[FALHA] ${e}`));
    process.exit(1);
  }

  const manifesto = JSON.parse(fs.readFileSync(MANIFESTO_PATH, "utf-8"));
  const linhasInventario = fs.readFileSync(INVENTARIO_PATH, "utf-8").trim().split(/\r?\n/).slice(1);

  if (linhasInventario.length !== manifesto.total_arquivos_pacote) {
    erros.push(`Divergência de contagem: CSV possui ${linhasInventario.length} itens, manifesto registra ${manifesto.total_arquivos_pacote}.`);
  }

  for (const [arqControle, hashEsperado] of Object.entries(manifesto.hashes_controle || {})) {
    if (sha256File(arqControle) !== hashEsperado) {
      erros.push(`Hash SHA-256 divergente no arquivo de controle: ${arqControle}`);
    }
  }

  for (const linha of linhasInventario) {
    const [caminho, , hashCsv] = linha.split(",");
    if (!fs.existsSync(caminho)) {
      erros.push(`Arquivo inventariado ausente no repositório: ${caminho}`);
      continue;
    }
    const hashAtual = sha256File(caminho);
    if (hashAtual !== hashCsv || manifesto.pacote?.[caminho] !== hashAtual) {
      erros.push(`Integridade violada (hash divergente) em: ${caminho}`);
    }
  }

  const docConteudo = fs.readFileSync(ENTREGA_PATH, "utf-8");
  if (!docConteudo.includes("# RB-076") || !docConteudo.includes("## Identificação")) {
    erros.push("Documentação docs/entregas/RB-076.md fora do padrão estrutural do projeto.");
  }

  if (erros.length > 0) {
    erros.forEach((e) => console.error(`[FALHA] ${e}`));
    process.exit(1);
  }

  console.log(`[SUCESSO] Validação reproduzível da RB-076 concluída (${linhasInventario.length} arquivos do pacote MVP verificados com SHA-256 OK).`);
}

main();
