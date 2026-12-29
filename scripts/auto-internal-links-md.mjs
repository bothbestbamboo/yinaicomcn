import fs from 'node:fs';
import path from 'node:path';

// ================= 配置区 =================
const ROOT_DIR = process.cwd();
const CONTENT_DIR = path.join(ROOT_DIR, 'content', 'post');
const LINK_MAP_PATH = path.join(ROOT_DIR, 'scripts', 'link-map.json');
const REPORT_PATH = path.join(ROOT_DIR, 'scripts', 'link-preview-md.md');

const SITE_ORIGIN = 'https://www.yinai.com.cn';
const MOTHERSHIP_ORIGIN = 'https://www.bambooindustry.com';

const MAX_TOTAL_LINKS_PER_FILE = 3;    // 单篇总链接上限（含主站外链，确保二次运行幂等）
const MAX_NEW_LINKS_PER_LINE = 1;      // 每段最多插 1 条，避免扎堆
const SKIP_FIRST_PARAGRAPH = true;     // 跳过正文首段导语

// 自动跳过的 7 篇串站/跑题旧文（不含 .md）
const SKIP_FILES = new Set([
  'outdoor-whirlpool-bathtub-privacy-ideas',
  'the-best-vases-for-dracaena-sanderiana',
  'how-to-choose-healthy-dracaena-sanderiana-stalks',
  'the-real-advantages-of-bamboo-fiber-towels',
  'why-bamboo-utensils-make-perfect-promotional-products',
  'why-bamboo-is-winning-in-the-sustainable-packaging-market',
  'bamboo-restaurant-supplies-market-opportunity',
]);

// 精选 10 篇高商业意图存量文 -> 各自精准挂载 1 条 bambooindustry.com 品类深链（中后段优先）
const MOTHERSHIP_WHITELIST = {
  'custom-bamboo-flooring-solutions-interior-design': {
    url: 'https://www.bambooindustry.com/product/flooring/',
    keywords: ['custom bamboo flooring', 'bamboo flooring solutions', 'strand-woven bamboo flooring', 'bamboo flooring'],
  },
  'strand-woven-bamboo-flooring-high-density-strength-durability': {
    url: 'https://www.bambooindustry.com/product/fossilized-caramel-130mm/',
    keywords: ['strand woven bamboo flooring', 'strand-woven bamboo flooring', 'strand woven bamboo', 'bamboo flooring'],
  },
  'bamboo-flooring-installation-tips': {
    url: 'https://www.bambooindustry.com/product/strand-click-natural/',
    keywords: ['click-lock bamboo flooring', 'click lock bamboo', 'floating bamboo', 'bamboo flooring'],
  },
  'outdoor-bamboo-flooring-specs-durability-buyer-criteria': {
    url: 'https://www.bambooindustry.com/product/deck-dark-small-ripple/',
    keywords: ['thermo-modified bamboo', 'thermo-treated bamboo', 'outdoor bamboo flooring', 'outdoor bamboo decking', 'strand-woven bamboo'],
  },
  'bamboo-decking-outdoor-spaces-design-performance': {
    url: 'https://www.bambooindustry.com/product/decking/',
    keywords: ['outdoor bamboo decking', 'exterior bamboo decking', 'bamboo decking', 'bamboo deck'],
  },
  'bamboo-plywood-strength-stability-sustainable-design': {
    url: 'https://www.bambooindustry.com/product/plywood/',
    keywords: ['architectural bamboo plywood', 'cross-laminated bamboo', 'bamboo plywood', 'bamboo panels'],
  },
  'bamboo-board-manufacturing-furniture-process': {
    url: 'https://www.bambooindustry.com/product/plywood-20-vertical-natural/',
    keywords: ['bamboo furniture panels', 'vertical bamboo plywood', 'bamboo boards', 'bamboo plywood'],
  },
  'bamboo-countertops-durable-stylish-modern-kitchens': {
    url: 'https://www.bambooindustry.com/product/plywood-bamboo-tabletop-carbonized-strand-woven/',
    keywords: ['bamboo countertops', 'bamboo countertop', 'bamboo worktops', 'bamboo tabletops'],
  },
  'bamboo-wall-cladding-ideas-homes-hotels-restaurants': {
    url: 'https://www.bambooindustry.com/product/bamboo-wall-cladding-interior-feature-walls/',
    keywords: ['bamboo wall cladding', 'interior bamboo cladding', 'bamboo feature walls', 'bamboo wall panels'],
  },
  'why-ergonomic-standing-experts-recommend-bothbest-bamboo-table-tops': {
    url: 'https://www.bambooindustry.com/product/bamboo-standing-desk-desktop/',
    keywords: ['Bothbest bamboo table tops', 'bamboo table tops', 'bamboo standing desk', 'bamboo desktops', 'bamboo tabletops'],
  },
};

const APPLY_MODE = process.argv.includes('--apply');
// =========================================

function escapeRegexWithHyphenFlex(str) {
  return str
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/[-‐‑–—]/g, '[-‐‑–—]');
}

function buildKeywordRegex(kw) {
  return new RegExp(
    `(?<![a-zA-Z0-9-])${escapeRegexWithHyphenFlex(kw)}(?![a-zA-Z0-9-])`,
    'i'
  );
}

function normalizeInternalUrl(url) {
  return (
    url
      .trim()
      .replace(/^https?:\/\/(www\.)?yinai\.com\.cn/i, '')
      .replace(/\/+$/, '')
      .toLowerCase() || '/'
  );
}

function extractExistingLinks(markdownBody) {
  const internalTargets = new Set();
  let totalInternal = 0;
  let totalMothership = 0;

  const mdLinkRegex = /(?<!!)\[[^\]]+\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  const htmlLinkRegex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>/gi;

  const record = (rawHref) => {
    const href = rawHref.trim();
    const lower = href.toLowerCase();
    if (lower.startsWith(MOTHERSHIP_ORIGIN) || /^https?:\/\/bambooindustry\.com/i.test(lower)) {
      totalMothership++;
      return;
    }
    if (href.startsWith('/') || lower.startsWith(SITE_ORIGIN)) {
      internalTargets.add(normalizeInternalUrl(href));
      totalInternal++;
    }
  };

  let m;
  while ((m = mdLinkRegex.exec(markdownBody)) !== null) record(m[1]);
  while ((m = htmlLinkRegex.exec(markdownBody)) !== null) record(m[1]);

  return { internalTargets, totalInternal, totalMothership };
}

function maskProtectedSpans(line) {
  const masks = [];
  const maskPattern =
    /<a\b[^>]*>[\s\S]*?<\/a>|!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|`[^`]+`|<[^>]+>|https?:\/\/[^\s)]+/gi;

  const masked = line.replace(maskPattern, (match) => {
    const token = `@@MASK_${masks.length}@@`;
    masks.push(match);
    return token;
  });

  return { masked, masks };
}

function unmaskSpans(line, masks) {
  return line.replace(/@@MASK_(\d+)@@/g, (_, idx) => masks[Number(idx)]);
}

function loadInternalRules() {
  if (!fs.existsSync(LINK_MAP_PATH)) {
    throw new Error(`找不到映射表: ${LINK_MAP_PATH}`);
  }
  const parsed = JSON.parse(fs.readFileSync(LINK_MAP_PATH, 'utf8'));
  const items = Array.isArray(parsed) ? parsed : parsed.internal || [];

  const rules = [];
  for (const item of items) {
    const normUrl = normalizeInternalUrl(item.url);
    const priority = item.priority ?? 50;
    for (const kw of item.keywords || []) {
      const cleanKw = kw.trim();
      if (!cleanKw) continue;
      rules.push({
        url: item.url.trim(),
        normUrl,
        priority,
        keyword: cleanKw,
        regex: buildKeywordRegex(cleanKw),
      });
    }
  }

  rules.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.keyword.length - a.keyword.length;
  });

  return rules;
}

function parseFrontmatter(content) {
  const tomlMatch = content.match(/^\+\+\+[ \t]*\r?\n[\s\S]*?\r?\n\+\+\+[ \t]*(?:\r?\n|$)/);
  if (tomlMatch) {
    return { type: 'toml', raw: tomlMatch[0], body: content.slice(tomlMatch[0].length) };
  }
  const yamlMatch = content.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
  if (yamlMatch) {
    return { type: 'yaml', raw: yamlMatch[0], body: content.slice(yamlMatch[0].length) };
  }
  return null;
}

function isDraftFrontmatter(fm) {
  if (fm.type === 'toml') return /^\s*draft\s*=\s*true\b/im.test(fm.raw);
  if (fm.type === 'yaml') return /^\s*draft:\s*true\b/im.test(fm.raw);
  return false;
}

function getEligibleLineIndices(lines) {
  const eligible = [];
  let inCodeFence = false;
  let skippedFirst = !SKIP_FIRST_PARAGRAPH;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    if (
      !trimmed ||
      /^#{1,6}\s/.test(trimmed) ||
      trimmed.startsWith('|') ||
      trimmed.startsWith('![') ||
      trimmed.startsWith('>') ||
      /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed) ||
      /^<[a-zA-Z!/]/.test(trimmed)
    ) {
      continue;
    }

    if (!skippedFirst) {
      skippedFirst = true;
      continue;
    }

    eligible.push(i);
  }

  return eligible;
}

function insertLinkInLine(line, regex, targetUrl) {
  const { masked, masks } = maskProtectedSpans(line);
  const match = regex.exec(masked);
  if (!match) return null;

  const matchedText = match[0];
  const replacement = `[${matchedText}](${targetUrl})`;
  const token = `@@MASK_${masks.length}@@`;
  masks.push(replacement);

  const nextMasked =
    masked.slice(0, match.index) +
    token +
    masked.slice(match.index + matchedText.length);

  const previewStart = Math.max(0, match.index - 35);
  const previewEnd = Math.min(nextMasked.length, match.index + token.length + 35);
  const snippet = unmaskSpans(nextMasked.slice(previewStart, previewEnd), masks);

  return {
    updatedLine: unmaskSpans(nextMasked, masks),
    anchor: matchedText,
    snippet: `...${snippet}...`,
  };
}

function processMarkdownFile(filePath, internalRules) {
  const fileBase = path.basename(filePath, path.extname(filePath));
  if (SKIP_FILES.has(fileBase.toLowerCase())) {
    return { skipped: true, reason: '跑题/串站旧文跳过', additions: [] };
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
  const content = bom ? raw.slice(1) : raw;
  const eol = content.includes('\r\n') ? '\r\n' : '\n';

  const fm = parseFrontmatter(content);
  if (!fm) {
    return { skipped: true, noFrontmatter: true, reason: '未检测到标准 Frontmatter', additions: [] };
  }
  if (isDraftFrontmatter(fm)) {
    return { skipped: true, reason: 'draft 草稿跳过', additions: [] };
  }

  // Hugo permalinks: post = "/p/:filename/"
  const selfUrlNorm = normalizeInternalUrl(`/p/${fileBase}/`);
  const { internalTargets, totalInternal, totalMothership } = extractExistingLinks(fm.body);

  const lines = fm.body.split(/\r?\n/);
  const eligibleIndices = getEligibleLineIndices(lines);
  const usedLineIndices = new Set();
  const additions = [];

  // 第一阶段：白名单文章在正文后半段植入 1 条主站 bambooindustry.com 深链
  let mothershipCount = totalMothership;
  const mothershipCfg = MOTHERSHIP_WHITELIST[fileBase];
  if (mothershipCfg && mothershipCount === 0 && eligibleIndices.length > 0) {
    // 优先从正文 35% 之后寻找合适段落，找不到再回退到前段（已排除首段）
    const splitAt = Math.floor(lines.length * 0.35);
    const laterIndices = eligibleIndices.filter((idx) => idx >= splitAt);
    const earlierIndices = eligibleIndices.filter((idx) => idx < splitAt);
    const searchOrder = [...laterIndices, ...earlierIndices];

    outer: for (const kw of mothershipCfg.keywords) {
      const regex = buildKeywordRegex(kw);
      for (const idx of searchOrder) {
        const res = insertLinkInLine(lines[idx], regex, mothershipCfg.url);
        if (!res) continue;
        lines[idx] = res.updatedLine;
        usedLineIndices.add(idx);
        mothershipCount++;
        additions.push({
          scope: 'mothership',
          lineNumber: idx + 1,
          anchor: res.anchor,
          url: mothershipCfg.url,
          snippet: res.snippet,
        });
        break outer;
      }
    }
  }

  // 第二阶段：补足站内 /p/:filename/ 互链（总链接不超过 MAX_TOTAL_LINKS_PER_FILE）
  const existingTotal = totalInternal + mothershipCount;
  const allowedNewInternal = Math.max(0, MAX_TOTAL_LINKS_PER_FILE - existingTotal);
  let newInternalAdded = 0;

  if (allowedNewInternal > 0) {
    for (const idx of eligibleIndices) {
      if (newInternalAdded >= allowedNewInternal) break;
      if (usedLineIndices.has(idx)) continue;

      let addedInLine = 0;
      for (const rule of internalRules) {
        if (newInternalAdded >= allowedNewInternal) break;
        if (addedInLine >= MAX_NEW_LINKS_PER_LINE) break;
        if (rule.normUrl === selfUrlNorm) continue;
        if (internalTargets.has(rule.normUrl)) continue;

        const res = insertLinkInLine(lines[idx], rule.regex, rule.url);
        if (!res) continue;

        lines[idx] = res.updatedLine;
        internalTargets.add(rule.normUrl);
        usedLineIndices.add(idx);
        newInternalAdded++;
        addedInLine++;

        additions.push({
          scope: 'internal',
          lineNumber: idx + 1,
          anchor: res.anchor,
          url: rule.url,
          snippet: res.snippet,
        });
      }
    }
  }

  if (additions.length === 0) {
    return { skipped: false, changed: false, additions: [] };
  }

  if (APPLY_MODE) {
    fs.writeFileSync(filePath, bom + fm.raw + lines.join(eol), 'utf8');
  }

  return {
    skipped: false,
    changed: true,
    existingInternal: totalInternal,
    existingMothership: totalMothership,
    additions,
  };
}

function main() {
  if (!fs.existsSync(CONTENT_DIR)) {
    console.error(`找不到文章目录: ${CONTENT_DIR}`);
    process.exit(1);
  }

  const internalRules = loadInternalRules();
  const files = fs
    .readdirSync(CONTENT_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort();

  const report = [
    `# Yinai.com.cn (Bothbest 卫星博客) 内链批量补全${APPLY_MODE ? '执行报告' : '预览报告（未修改文件）'}`,
    ``,
    `- 生成时间: ${new Date().toLocaleString()}`,
    `- 扫描目录: \`${CONTENT_DIR}\``,
    `- 扫描文件总数: ${files.length}`,
    ``,
  ];

  let modifiedFiles = 0;
  let skippedFiles = 0;
  let totalInternalAdded = 0;
  let totalMothershipAdded = 0;
  const mothershipSummary = [];
  const fmWarnings = [];

  for (const file of files) {
    const res = processMarkdownFile(path.join(CONTENT_DIR, file), internalRules);
    if (res.noFrontmatter) fmWarnings.push(file);
    if (res.skipped) {
      skippedFiles++;
      continue;
    }
    if (res.changed) {
      modifiedFiles++;
      report.push(`## ${file}（原有站内 ${res.existingInternal} / 主站 ${res.existingMothership}，本次新增 ${res.additions.length} 条）`);
      for (const add of res.additions) {
        if (add.scope === 'mothership') {
          totalMothershipAdded++;
          mothershipSummary.push(`- \`${file}\`（第 ${add.lineNumber} 行）→ \`[${add.anchor}](${add.url})\``);
          report.push(`- **[主站深链 → bambooindustry.com]** 正文第 ${add.lineNumber} 行：\`[${add.anchor}](${add.url})\``);
        } else {
          totalInternalAdded++;
          report.push(`- [站内互链] 正文第 ${add.lineNumber} 行：\`[${add.anchor}](${add.url})\``);
        }
        report.push(`  > ${add.snippet}`);
      }
      report.push('');
    }
  }

  report.splice(
    5,
    0,
    `- 自动跳过（跑题/草稿）: **${skippedFiles}** 篇`,
    `- 命中补链文件数: **${modifiedFiles}** 篇`,
    `- 新增站内互链: **${totalInternalAdded}** 条`,
    `- 新增主站深链（bambooindustry.com）: **${totalMothershipAdded}** 条`
  );

  if (mothershipSummary.length > 0) {
    report.splice(10, 0, ``, `## 主站深链总览（共 ${mothershipSummary.length} 篇命中）`, ``, ...mothershipSummary, ``);
  }

  if (fmWarnings.length > 0) {
    report.push(`## 警告：未检测到标准 Frontmatter 的文件`, ``, ...fmWarnings.map((f) => `- \`${f}\``), ``);
  }

  fs.writeFileSync(REPORT_PATH, report.join('\n'), 'utf8');

  console.log('========================================');
  console.log(APPLY_MODE ? '✅ yinaicomcn 已执行真实写入 (--apply)' : '👀 yinaicomcn 预览完成（未修改任何文件）');
  console.log(`扫描: ${files.length} 篇 | 跳过: ${skippedFiles} 篇 | 命中: ${modifiedFiles} 篇`);
  console.log(`新增站内互链: ${totalInternalAdded} 条 | 新增主站深链: ${totalMothershipAdded} 条`);
  console.log(`预览报告: ${REPORT_PATH}`);
  if (!APPLY_MODE) {
    console.log('确认无误后执行: node scripts/auto-internal-links-md.mjs --apply');
  }
  console.log('========================================');
}

main();
