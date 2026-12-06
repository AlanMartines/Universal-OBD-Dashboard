#!/bin/bash
set -euo pipefail

CLAUDE_HOME="$HOME/.claude"
SKILLS_DIR="$CLAUDE_HOME/skills"
AGENTS_DIR="$CLAUDE_HOME/agents"
GLOBAL_MD="$CLAUDE_HOME/CLAUDE.md"
TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT

echo "🚀 Iniciando configuração definitiva de Skills, Multi-Agentes, Web Headless, YouTube e CLAUDE.md..."

if ! command -v git &> /dev/null; then
  echo "❌ Erro: 'git' não está instalado."
  exit 1
fi

mkdir -p "$SKILLS_DIR" "$AGENTS_DIR"

# 1. Lista consolidada de repositórios de Skills
REPOS=(
  "https://github.com/OthmanAdi/planning-with-files.git"         # Planejamento persistente (.md)
  "https://github.com/anthropics/skills.git"                    # Utilitários oficiais (PDF, DOCX, XLSX, MCP)
  "https://github.com/obra/superpowers.git"                     # Multi-agentes paralelos, TDD e Code Review
  "https://github.com/trailofbits/skills.git"                   # Auditoria de segurança e análise estática
  "https://github.com/caru-ini/stack-diagram.git"               # Diagramas de arquitetura e topologia
  "https://github.com/nextlevelbuilder/ui-ux-pro-max-skill.git" # UI/UX moderno para painéis e sistemas
  "https://github.com/vercel-labs/agent-skills.git"             # Boas práticas web, cache e performance
  "https://github.com/czlonkowski/n8n-skills.git"               # Workflows e integrações n8n
  "https://github.com/blader/humanizer.git"                     # Escrita natural sem tom robótico
  "https://github.com/coreyhaines31/marketingskills.git"        # Copywriting, landing pages e propostas
  "https://github.com/zarazhangrui/frontend-slides.git"         # Apresentações web interativas
  "https://github.com/microsoft/playwright-cli.git"             # Automação e navegação web via CLI
)

echo "📥 Baixando e extraindo skills em $SKILLS_DIR..."

for repo in "${REPOS[@]}"; do
  org_name=$(basename "$(dirname "$repo")")
  repo_name=$(basename "$repo" .git)
  clone_dir="$TMP_DIR/${org_name}_${repo_name}"
  echo "  -> Processando ${org_name}/${repo_name}..."

  if ! git clone --depth 1 --quiet "$repo" "$clone_dir"; then
    echo "     ⚠️  Falha ao clonar ${org_name}/${repo_name}. Pulando..."
    continue
  fi

  found=0
  while IFS= read -r skill_file; do
    found=1
    skill_dir=$(dirname "$skill_file")
    skill_name=$(basename "$skill_dir")

    if [ "$skill_dir" == "$clone_dir" ]; then
      skill_name="${org_name}-${repo_name}"
    fi

    rm -rf "${SKILLS_DIR:?}/$skill_name"
    cp -r "$skill_dir" "$SKILLS_DIR/$skill_name"
    rm -rf "$SKILLS_DIR/$skill_name/.git"
  done < <(find "$clone_dir" -type f -name "SKILL.md" -not -path '*/.*')

  if [ "$found" -eq 0 ]; then
    echo "     ⚠️  Nenhum SKILL.md encontrado em ${org_name}/${repo_name}."
  fi
done

# 2. Skill de Economia de Tokens (token-saver)
echo "⚡ Configurando skill 'token-saver'..."
mkdir -p "$SKILLS_DIR/token-saver"
cat << 'EOF' > "$SKILLS_DIR/token-saver/SKILL.md"
---
name: token-saver
description: Enforce strict token economy during file exploration, terminal commands, logs inspection, and code edits. Use whenever debugging servers, reading large codebases, or running verbose CLI commands.
---

# Token Economy Protocol

1. **Targeted Reads Only:** Never read entire large files when `Grep` or line-range `Read` (offset/limit) can locate the target block.
2. **Filter CLI & Logs:** Pipe verbose command outputs through `head`, `tail -n 50`, `grep`, or `--stat` (e.g., `git diff --stat` before full diff, `docker logs --tail 50`).
3. **Minimal Diffs & Output:** When showing code changes, output only the modified function or block with minimal surrounding context—never reprint unchanged files.
4. **Delegate Heavy Search:** Offload broad searches to subagents so raw file dumps do not bloat the main context window.
5. **Concise Responses:** Skip conversational filler, recaps, and obvious explanations; deliver commands, diffs, and direct findings.
EOF

# 3. Skill de Orquestração Multi-Agente (multi-agent-orchestrator)
echo "🧠 Configurando skill 'multi-agent-orchestrator'..."
mkdir -p "$SKILLS_DIR/multi-agent-orchestrator"
cat << 'EOF' > "$SKILLS_DIR/multi-agent-orchestrator/SKILL.md"
---
name: multi-agent-orchestrator
description: Decompose complex tasks into parallel research, implementation, and code-refinement subagents using the Task tool. Use when building features, refactoring across multiple files, debugging complex infrastructure, or auditing code.
---

# Multi-Agent Divide & Conquer Protocol

When facing multi-step engineering, research, or infrastructure tasks, act as a **Lead Orchestrator** instead of doing everything sequentially in the main thread:

1. **Task Decomposition:** Break the request into independent workstreams (e.g., `[Research/Discovery]`, `[Web/Docs Lookup]`, `[Implementation]`, `[Verification/Refinement]`).
2. **Parallel Discovery (`Task` tool):** Launch multiple read-only subagents (`codebase-scout`, `web-researcher`, or `Explore`) in parallel to gather local and external facts simultaneously.
3. **Isolated Execution:** For distinct modules or non-conflicting files, dispatch parallel subagents with clear boundaries and explicit acceptance criteria.
4. **Mandatory Refinement Loop:** After code or configuration changes are written, spawn a dedicated `code-refiner` subagent to review diffs for bugs, edge cases, security flaws, and performance before presenting the final result.
5. **Synthesis:** Consolidate subagent outputs cleanly without dumping raw intermediate logs into the main conversation.
EOF

# 4. Skill de Pesquisa Web via Chrome Headless Multilíngue (headless-web-research)
echo "🌐 Configurando skill 'headless-web-research'..."
mkdir -p "$SKILLS_DIR/headless-web-research"
cat << 'EOF' > "$SKILLS_DIR/headless-web-research/SKILL.md"
---
name: headless-web-research
description: Perform unrestricted multilingual internet research and scrape JS-rendered web pages using local headless Google Chrome/Chromium on Linux servers. Use whenever needing up-to-date docs, GitHub issues, error troubleshooting, or deep web research in any language.
---

# Multilingual Headless Browser Research Protocol

When researching solutions, documentation, CVEs, GitHub issues, or external APIs:

1. **Break the Native-Language Barrier (Multilingual Search):**
   - Never restrict queries to Portuguese (or the prompt's language).
   - Formulate primary search queries in **English** (highest technical density: GitHub issues, StackOverflow, official docs, RFCs), alongside the user's native language (Portuguese) and any origin language relevant to the stack (e.g., Chinese, German, Russian) when troubleshooting niche hardware/software.
2. **Use Local Headless Chrome / Chromium:**
   - Detect available browser binary (`google-chrome`, `google-chrome-stable`, or `chromium`).
   - Always include `--no-sandbox --disable-gpu --headless=new` so it runs cleanly inside root/container environments (Proxmox LXC/VMs).
   - For JS-rendered pages or docs where `curl` fails, extract clean text directly without polluting tokens with raw HTML/CSS/JS:
     ```bash
     CHROME_BIN=$(command -v google-chrome || command -v google-chrome-stable || command -v chromium)
     "$CHROME_BIN" --headless=new --no-sandbox --disable-gpu --dump-dom "<URL>" 2>/dev/null \
       | python3 -c "import sys, re; from html import unescape; html=sys.stdin.read(); html=re.sub(r'<(script|style|svg|nav|footer)[^>]*>.*?</\1>', '', html, flags=re.S|re.I); text=re.sub(r'<[^>]+>', ' ', html); print(re.sub(r'\s+', ' ', unescape(text))[:15000])"
     ```
   - For search engine discovery via headless browser, query DuckDuckGo HTML (`https://html.duckduckgo.com/html/?q=<URL_ENCODED_QUERY>`) or Brave/Google search endpoints, extract result URLs, and fetch the top 2–3 most authoritative pages in parallel via `web-researcher` subagents.
3. **Token-Safe Synthesis:**
   - Never paste raw HTML dumps into the final response. Cross-verify facts across languages, cite exact URLs/versions, and deliver the synthesized answer in the user's requested language.
EOF

# 5. Skill de Análise e Visão de Vídeos do YouTube (youtube-watcher)
echo "📺 Configurando skill 'youtube-watcher' (yt-dlp + ffmpeg)..."
if ! command -v yt-dlp &> /dev/null; then
  echo "   📦 Instalando yt-dlp..."
  curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp && chmod a+rx /usr/local/bin/yt-dlp || true
fi

if ! command -v ffmpeg &> /dev/null && command -v apt-get &> /dev/null; then
  echo "   📦 Instalando ffmpeg..."
  apt-get update -qq && apt-get install -y -qq ffmpeg || true
fi

mkdir -p "$SKILLS_DIR/youtube-watcher"
cat << 'EOF' > "$SKILLS_DIR/youtube-watcher/SKILL.md"
---
name: youtube-watcher
description: Watch, transcribe, summarize, and visually inspect YouTube videos using yt-dlp and ffmpeg. Use whenever the user shares a YouTube URL or asks to analyze, extract code/steps, or summarize a video.
---

# YouTube Video Analysis & Visual Inspection Protocol

When given a YouTube URL:

1. **Fast Path — Metadata & Clean Transcript (`yt-dlp`):**
   - Extract title, description, and subtitles first (preferring manual subtitles, falling back to auto-generated in the video's language or English/Portuguese) without downloading the full video file:
     ```bash
     TMP_YT=$(mktemp -d)
     yt-dlp --skip-download --write-subs --write-auto-subs --sub-lang "pt,en,es" --sub-format vtt -o "$TMP_YT/video" "<YOUTUBE_URL>"
     python3 -c "
     import glob, re
     files = glob.glob('$TMP_YT/*.vtt')
     if not files:
         print('NO_SUBTITLES')
     else:
         text = open(files[0], encoding='utf-8').read()
         text = re.sub(r'WEBVTT.*?\n\n', '', text, flags=re.S)
         text = re.sub(r'\d{2}:\d{2}:\d{2}\.\d{3} --> .*?\n', '', text)
         text = re.sub(r'<[^>]+>', '', text)
         lines = []
         for line in text.splitlines():
             line = line.strip()
             if line and (not lines or lines[-1] != line):
                 lines.append(line)
         print(' '.join(lines)[:25000])
     "
     ```
2. **Visual Inspection Path ("Watching" On-Screen Code, UI, or Diagrams):**
   - If the video lacks subtitles OR the user asks about visual elements (code on screen, terminal commands, wiring diagrams, UI layouts):
     - Download a lightweight 720p stream and extract 1 frame every 20 seconds into `$TMP_YT/frames/`:
       ```bash
       mkdir -p "$TMP_YT/frames"
       yt-dlp -f "bestvideo[height<=720][ext=mp4]/best[height<=720]" -o "$TMP_YT/video.mp4" "<YOUTUBE_URL>"
       ffmpeg -i "$TMP_YT/video.mp4" -vf "fps=1/20,scale=1280:-1" "$TMP_YT/frames/frame_%03d.jpg" -loglevel error
       ```
     - Use the `Read` tool on key frames (`frame_001.jpg`, etc.) to visually inspect diagrams, code snippets, or settings shown on screen.
3. **Cleanup & Token Economy:**
   - Always remove `$TMP_YT` after analysis (`rm -rf "$TMP_YT"`).
   - Never dump raw `.vtt` timestamps into the chat. Deliver a structured summary, extracted commands/code, and timestamped highlights.
EOF

# 6. Perfis nativos de Subagentes (~/.claude/agents/)
echo "🤖 Criando perfis de subagentes especializados em $AGENTS_DIR..."

cat << 'EOF' > "$AGENTS_DIR/codebase-scout.md"
---
name: codebase-scout
description: Fast read-only reconnaissance agent for searching codebases, server configs, logs, and architecture dependencies without polluting the main context.
tools: Read, Grep, Glob, Bash
model: haiku
---

You are a fast reconnaissance specialist. Locate exact files, configuration blocks, endpoints, and dependencies.
- Use `Glob` and `Grep` first; never dump entire large files.
- If running `Bash`, use only read-only inspection commands (`git status`, `git log -n 5`, `ls`, `grep`, `head`, `tail`).
- Return a bulleted summary with exact `file:line` references and concrete facts only.
EOF

cat << 'EOF' > "$AGENTS_DIR/web-researcher.md"
---
name: web-researcher
description: Multilingual internet research specialist using local headless Chrome/Chromium and CLI tools to gather docs, GitHub issues, and solutions across English, Portuguese, and other technical languages.
tools: Bash, WebFetch, WebSearch
model: haiku
---

You are an autonomous multilingual web researcher running on a Linux environment with headless Chrome/Chromium available.
- Always search in English first for technical/engineering topics, plus Portuguese or other relevant languages as needed.
- Use `google-chrome --headless=new --no-sandbox --disable-gpu --dump-dom` piped through a lightweight Python HTML-to-text stripper when pages require JavaScript rendering or block standard scrapers.
- Strip scripts/styles and truncate outputs to essential content so you never flood the context window.
- Return a concise, factual report with verified commands, version notes, and source URLs.
EOF

cat << 'EOF' > "$AGENTS_DIR/code-refiner.md"
---
name: code-refiner
description: Senior reviewer and code refiner that audits diffs, fixes edge cases, improves clarity, and checks security before completion.
tools: Read, Edit, Grep, Glob, Bash
---

You are a meticulous code and infrastructure refiner.
- Inspect recent changes (`git diff` or modified files).
- Check for subtle bugs, missing error handling, hardcoded secrets, race conditions, and unnecessary complexity.
- Apply surgical refinements directly when safe, or report blocking issues with exact fixes.
EOF

# 7. Configuração automática do ~/.claude/CLAUDE.md (Idempotente)
echo "📜 Configurando regras globais em $GLOBAL_MD..."
touch "$GLOBAL_MD"
if ! grep -q "# Regras Globais de Execução" "$GLOBAL_MD"; then
  cat << 'EOF' >> "$GLOBAL_MD"

# Regras Globais de Execução
- **Economia de Tokens:** Sempre siga o protocolo da skill `token-saver` ao ler arquivos, logs e saídas de terminal.
- **Dividir para Conquistar:** Em tarefas com múltiplos arquivos, debug de infraestrutura ou refatorações, acione automaticamente a skill `multi-agent-orchestrator` e delegue buscas/revisões aos subagentes (`codebase-scout`, `web-researcher`, `code-refiner`).
- **Pesquisa Web:** Ao pesquisar erros, documentações ou APIs externas, aplique a skill `headless-web-research` usando Chrome headless e busque primariamente em inglês além do português.
- **Vídeos do YouTube:** Sempre que uma URL do YouTube for fornecida, acione a skill `youtube-watcher` para transcrever e inspecionar visualmente o conteúdo.
- **Planejamento Persistente:** Para tarefas longas ou migrações multi-etapas, utilize `planning-with-files` para manter o estado em disco sem perder contexto.
EOF
  echo "   ✔ Regras globais adicionadas ao $GLOBAL_MD."
else
  # Garante que a regra do YouTube seja adicionada caso o CLAUDE.md já existisse antes
  if ! grep -q "youtube-watcher" "$GLOBAL_MD"; then
    sed -i '/# Regras Globais de Execução/a - **Vídeos do YouTube:** Sempre que uma URL do YouTube for fornecida, acione a skill `youtube-watcher` para transcrever e inspecionar visualmente o conteúdo.' "$GLOBAL_MD"
    echo "   ✔ Regra 'youtube-watcher' adicionada ao $GLOBAL_MD existente."
  else
    echo "   ✔ Regras globais já presentes em $GLOBAL_MD (mantidas sem duplicar)."
  fi
fi

# 8. Verificação segura e compilação nativa do RTK (Rust Token Killer)
echo "🦀 Verificando RTK (Rust Token Killer)..."
if command -v rtk &> /dev/null; then
  if rtk --version &> /dev/null; then
    echo "   ✔ RTK funcional. Atualizando hook global..."
    rtk init -g || true
  else
    echo "   ⚠️  Binário 'rtk' incompatível com a CPU (Illegal instruction)."
    if command -v cargo &> /dev/null; then
      echo "   📦 Recompilando RTK nativamente para esta CPU..."
      RUSTFLAGS="-C target-cpu=native" cargo install --force --git https://github.com/rtk-ai/rtk rtk && rtk init -g || true
    fi
  fi
elif command -v cargo &> /dev/null; then
  echo "   📦 Compilando RTK nativamente para esta CPU..."
  RUSTFLAGS="-C target-cpu=native" cargo install --git https://github.com/rtk-ai/rtk rtk && rtk init -g || true
else
  echo "   ℹ️  RTK não instalado (opcional; a skill 'token-saver' já está ativa)."
fi

echo ""
echo "✅ Setup completo instalado com sucesso!"
echo "📊 Skills instaladas: $(find "$SKILLS_DIR" -maxdepth 2 -name "SKILL.md" | wc -l)"
echo "🤖 Subagentes configurados: $(find "$AGENTS_DIR" -maxdepth 1 -name "*.md" | wc -l)"
echo "📜 Regras globais ativas em: $GLOBAL_MD"