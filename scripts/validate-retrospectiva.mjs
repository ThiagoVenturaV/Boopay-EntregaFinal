import { execSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";

const RETRO_JSON_PATH = "docs/evidencias/RB-080/retrospectiva.json";
const CONTRIB_CSV_PATH = "docs/evidencias/RB-080/contribuicoes.csv";
const MANIFESTO_PATH = "docs/evidencias/RB-080/manifesto.json";
const ENTREGA_PATH = "docs/entregas/RB-080.md";

function sha256File(filePath) {
  const buffer = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function coletarContribuicoesGit() {
  const raw = execSync('git shortlog -sn --all --no-merges', { encoding: "utf-8" });
  const linhas = raw.trim().split(/\r?\n/).filter(Boolean);
  return linhas.map((linha) => {
    const match = linha.trim().match(/^(\d+)\s+(.+)$/);
    return {
      commits: match ? Number(match[1]) : 0,
      autor: match ? match[2].trim() : linha.trim(),
    };
  });
}

function coletarEntregasDocumentadas() {
  if (!fs.existsSync("docs/entregas")) return [];
  return fs
    .readdirSync("docs/entregas")
    .filter((f) => /^RB-\d+\.md$/i.test(f))
    .sort();
}

function main() {
  const erros = [];
  const modoGenerate = process.argv.includes("--generate");

  if (modoGenerate) {
    const contribGit = coletarContribuicoesGit();
    const entregas = coletarEntregasDocumentadas();
    const totalCommits = contribGit.reduce((acc, item) => acc + item.commits, 0);

    const retrospectiva = {
      id: "RB-080",
      titulo: "Registrar contribuições e retrospectiva",
      data_registro: "2026-11-22",
      autor_registro: "Conceição Sabino (@cesab-ino)",
      metricas_repositorio: {
        total_commits_analisados: totalCommits,
        total_contribuidores_git: contribGit.length,
        total_entregas_rb_documentadas: entregas.length,
        entregas_identificadas: entregas,
      },
      retrospectiva: {
        pontos_positivos: [
          "Padronização das entregas técnicas em docs/entregas/RB-XXX.md com critérios de aceite e rastreabilidade.",
          "Adoção de scripts reproduzíveis em Node.js (.mjs) e manifestos SHA-256 para auditabilidade dos artefatos.",
          "Revisão por pares estruturada via Pull Requests em Draft antes da integração na main."
        ],
        pontos_de_atencao: [
          "Sincronização do OneDrive no Windows gerando bloqueios de arquivo (index.lock e EBUSY) durante operações Git.",
          "Necessidade de manter encoding UTF-8 sem BOM em arquivos JSON, CSV e Markdown."
        ],
        acoes_de_melhoria: [
          "Executar fluxos críticos de build e Git em workspaces locais fora de pastas sincronizadas em nuvem.",
          "Validar links e formatação com npm run check:docs e git diff --check antes de cada push."
        ]
      },
      contribuicoes_git: contribGit,
    };

    fs.writeFileSync(RETRO_JSON_PATH, JSON.stringify(retrospectiva, null, 2) + "\n", "utf-8");

    const linhasCsv = ["autor,commits,participacao_percentual"];
    for (const c of contribGit) {
      const pct = totalCommits > 0 ? ((c.commits / totalCommits) * 100).toFixed(2) : "0.00";
      const autorEscapado = `"${c.autor.replace(/"/g, '""')}"`;
      linhasCsv.push(`${autorEscapado},${c.commits},${pct}%`);
    }
    fs.writeFileSync(CONTRIB_CSV_PATH, linhasCsv.join("\n") + "\n", "utf-8");

    const manifesto = {
      tarefa: "RB-080",
      data_geracao: "2026-11-22",
      total_contribuidores: contribGit.length,
      total_commits: totalCommits,
      hashes_sha256: {
        [RETRO_JSON_PATH]: sha256File(RETRO_JSON_PATH),
        [CONTRIB_CSV_PATH]: sha256File(CONTRIB_CSV_PATH),
      },
    };

    fs.writeFileSync(MANIFESTO_PATH, JSON.stringify(manifesto, null, 2) + "\n", "utf-8");
    console.log(`[INFO] Retrospectiva e contribuições geradas (${contribGit.length} contribuidores, ${totalCommits} commits analisados).`);
  }

  for (const arq of [RETRO_JSON_PATH, CONTRIB_CSV_PATH, MANIFESTO_PATH, ENTREGA_PATH]) {
    if (!fs.existsSync(arq)) {
      erros.push(`Arquivo obrigatório ausente: ${arq}`);
    }
  }

  if (erros.length > 0) {
    erros.forEach((e) => console.error(`[FALHA] ${e}`));
    process.exit(1);
  }

  const retro = JSON.parse(fs.readFileSync(RETRO_JSON_PATH, "utf-8"));
  const manifesto = JSON.parse(fs.readFileSync(MANIFESTO_PATH, "utf-8"));
  const linhasCsv = fs.readFileSync(CONTRIB_CSV_PATH, "utf-8").trim().split(/\r?\n/).slice(1);

  if (retro.id !== "RB-080") {
    erros.push("Identificador inválido em retrospectiva.json (esperado id='RB-080').");
  }

  if (!retro.retrospectiva?.pontos_positivos?.length || !retro.retrospectiva?.acoes_de_melhoria?.length) {
    erros.push("Seções obrigatórias da retrospectiva vazias em retrospectiva.json.");
  }

  if (linhasCsv.length !== manifesto.total_contribuidores) {
    erros.push(`Divergência entre CSV (${linhasCsv.length} linhas) e manifesto (${manifesto.total_contribuidores} contribuidores).`);
  }

  for (const [arq, hashEsperado] of Object.entries(manifesto.hashes_sha256 || {})) {
    if (sha256File(arq) !== hashEsperado) {
      erros.push(`Hash SHA-256 divergente em: ${arq}`);
    }
  }

  const doc = fs.readFileSync(ENTREGA_PATH, "utf-8");
  if (!doc.includes("# RB-080") || !doc.includes("## Identificação")) {
    erros.push("Documentação docs/entregas/RB-080.md fora do padrão estrutural do projeto.");
  }

  if (erros.length > 0) {
    erros.forEach((e) => console.error(`[FALHA] ${e}`));
    process.exit(1);
  }

  console.log(`[SUCESSO] Validação reproduzível da RB-080 concluída (${linhasCsv.length} contribuidores, retrospectiva e hashes SHA-256 OK).`);
}

main();
