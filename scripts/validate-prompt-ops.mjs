import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const REGISTRO_PATH = "docs/evidencias/RB-071/registro-individual.json";
const CONSOLIDADO_PATH = "docs/evidencias/RB-071/registro-consolidado.csv";
const MANIFESTO_PATH = "docs/evidencias/RB-071/manifesto.json";
const ENTREGA_PATH = "docs/entregas/RB-071.md";

function sha256File(filePath) {
  const buffer = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function main() {
  const erros = [];

  for (const filePath of [REGISTRO_PATH, CONSOLIDADO_PATH, ENTREGA_PATH]) {
    if (!fs.existsSync(filePath)) {
      erros.push(`Arquivo obrigatório ausente: ${filePath}`);
    }
  }

  if (erros.length > 0) {
    erros.forEach((e) => console.error(`[ERRO] ${e}`));
    process.exit(1);
  }

  // 1. Validar JSON individual
  let registro;
  try {
    registro = JSON.parse(fs.readFileSync(REGISTRO_PATH, "utf-8"));
  } catch (err) {
    console.error(`[ERRO] JSON inválido em ${REGISTRO_PATH}: ${err.message}`);
    process.exit(1);
  }

  const camposObrigatorios = ["id", "data_execucao", "autor", "categoria", "titulo", "status", "artefatos"];
  for (const campo of camposObrigatorios) {
    if (!(campo in registro)) {
      erros.push(`Campo obrigatório ausente no registro individual: ${campo}`);
    }
  }

  if (registro.id !== "RB-071") {
    erros.push(`ID esperado 'RB-071', encontrado '${registro.id}'`);
  }

  // 2. Validar CSV consolidado
  const linhasCsv = fs.readFileSync(CONSOLIDADO_PATH, "utf-8").trim().split(/\r?\n/);
  if (linhasCsv.length < 2) {
    erros.push("O arquivo consolidado precisa conter cabeçalho e ao menos um registro.");
  } else {
    const cabecalho = linhasCsv[0].split(",");
    const idxId = cabecalho.indexOf("id");
    const idxStatus = cabecalho.indexOf("status");
    const idxRegistro = cabecalho.indexOf("caminho_registro");
    const idxEntrega = cabecalho.indexOf("caminho_entrega");

    const linhaRb071 = linhasCsv
      .slice(1)
      .map((l) => l.split(","))
      .find((cols) => cols[idxId] === "RB-071");

    if (!linhaRb071) {
      erros.push("Registro RB-071 não localizado no CSV consolidado.");
    } else {
      if (linhaRb071[idxStatus] !== registro.status) {
        erros.push("Divergência de status entre registro individual e consolidado.");
      }
      if (linhaRb071[idxRegistro] !== REGISTRO_PATH) {
        erros.push(`Caminho de registro divergente no CSV: ${linhaRb071[idxRegistro]}`);
      }
      if (linhaRb071[idxEntrega] !== ENTREGA_PATH) {
        erros.push(`Caminho de entrega divergente no CSV: ${linhaRb071[idxEntrega]}`);
      }
    }
  }

  // 3. Gerar ou validar manifesto SHA-256
  const hashesAtuais = {
    [REGISTRO_PATH]: sha256File(REGISTRO_PATH),
    [CONSOLIDADO_PATH]: sha256File(CONSOLIDADO_PATH),
  };

  if (process.argv.includes("--write-manifest")) {
    const manifesto = {
      tarefa: "RB-071",
      gerado_em: "2026-11-19",
      arquivos: hashesAtuais,
    };
    fs.writeFileSync(MANIFESTO_PATH, JSON.stringify(manifesto, null, 2) + "\n", "utf-8");
    console.log(`[INFO] Manifesto atualizado em ${MANIFESTO_PATH}`);
  } else {
    if (!fs.existsSync(MANIFESTO_PATH)) {
      erros.push(`Manifesto ausente: ${MANIFESTO_PATH}. Execute com --write-manifest primeiro.`);
    } else {
      const manifesto = JSON.parse(fs.readFileSync(MANIFESTO_PATH, "utf-8"));
      for (const [arq, hashEsperado] of Object.entries(hashesAtuais)) {
        if (manifesto.arquivos?.[arq] !== hashEsperado) {
          erros.push(`Hash SHA-256 divergente para ${arq}`);
        }
      }
    }
  }

  // 4. Validar documentação da entrega
  const docConteudo = fs.readFileSync(ENTREGA_PATH, "utf-8");
  if (!docConteudo.includes("# RB-071") || !docConteudo.includes("## Identificação")) {
    erros.push("Documentação docs/entregas/RB-071.md fora do padrão estrutural do projeto.");
  }

  if (erros.length > 0) {
    erros.forEach((e) => console.error(`[FALHA] ${e}`));
    process.exit(1);
  }

  console.log("[SUCESSO] Validação reproduzível da RB-071 concluída (integridade JSON, CSV, SHA-256 e docs OK).");
}

main();
