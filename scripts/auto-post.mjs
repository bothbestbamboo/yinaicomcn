import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

// ================= 1. 站点配置 =================
const SITE_HOST = ['www', 'yinai', 'com', 'cn'].join('.');
const SITE_DOMAIN = 'https://' + SITE_HOST;
const POST_URL_PREFIX = '/p/';
const IMAGE_PUBLIC_PREFIX = '/assets/image/';
const AUTO_GIT_PUSH = true;
const GIT_BRANCH = 'main';

const ROOT_DIR = process.cwd();
const TITLES_FILE = fs.existsSync(path.join(ROOT_DIR, 'titles.json'))
  ? path.join(ROOT_DIR, 'titles.json')
  : path.join(ROOT_DIR, 'scripts', 'titles.json');
const POSTS_DIR = path.join(ROOT_DIR, 'content', 'post');
const IMAGES_DIR = path.join(ROOT_DIR, 'static', 'assets', 'image');
const IMAGE_PROMPTS_FILE = path.join(ROOT_DIR, 'scripts', 'image-prompts.md');

const EXISTING_CATEGORIES = [
  'Bamboo',
  'Flooring-Guides',
  'Bathroom',
  'Flooring',
  'Plywood',
  'Sustainable Building Materials',
];

const EXISTING_TAGS = [
  'Bamboo-Flooring',
  'Bamboo-Decking',
  'Pine-Plywood',
  'Bamboo-Desktop',
  'Bamboo-Plywood',
  'Bamboo-Veneer',
  'Building-Materials',
  'Flooring-Comparison',
  'Flooring-Specifications',
  'Hardwood Alternatives',
];

const TEMPLATE_MARKERS = [
  'clean-seo-slug-here',
  'optimized title with core keywords first',
  'keyword-first article title here',
  'full ~1500-word markdown body',
  'full ~1,500-word markdown body',
];

fs.mkdirSync(POSTS_DIR, { recursive: true });
fs.mkdirSync(IMAGES_DIR, { recursive: true });
fs.mkdirSync(path.dirname(IMAGE_PROMPTS_FILE), { recursive: true });

// ================= 2. 工具函数 =================
function isTaskPending(item) {
  if (!item) return false;
  if (item.published === true) return false;
  if (item.published === false) return true;
  return !item.title || !item.title.trim() || !item.slug || !item.slug.trim();
}

function getBeijingIsoTime() {
  const now = new Date();
  const cst = new Date(now.getTime() + now.getTimezoneOffset() * 60000 + 8 * 3600000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${cst.getFullYear()}-${pad(cst.getMonth() + 1)}-${pad(cst.getDate())}T${pad(cst.getHours())}:${pad(cst.getMinutes())}:${pad(cst.getSeconds())}+08:00`;
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function stripJpegExif(buffer) {
  if (buffer.length < 2 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return buffer;
  const chunks = [buffer.subarray(0, 2)];
  let offset = 2;
  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    const marker = buffer[offset + 1];
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    const segmentLength = buffer.readUInt16BE(offset + 2);
    const nextOffset = offset + 2 + segmentLength;
    if (marker !== 0xe1) chunks.push(buffer.subarray(offset, nextOffset));
    offset = nextOffset;
  }
  return Buffer.concat(chunks);
}

function repairCorruptedSymbols(text) {
  if (!text) return '';
  return String(text)
    .replace(/(\d+(?:\.\d+)?)\uFFFD+([CF]\b)/g, '$1°$2')
    .replace(/\uFFFD+(\d+(?:\.\d+)?\s*(?:°[CF]|mm|cm|%|kg\/m3|lbf|PSI))/gi, '±$1')
    .replace(/(\d+(?:\.\d+)?)\uFFFD+C(\d+(?:\.\d+)?)/g, '$1-$2')
    .replace(/(\d+(?:\.\d+)?)\uFFFD+(\d+(?:\.\d+)?)/g, '$1-$2')
    .replace(/([a-zA-Z])\uFFFD+([a-zA-Z])/g, '$1—$2')
    .replace(/\uFFFD+/g, '');
}

function cleanTilde(text) {
  return repairCorruptedSymbols(text)
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/[~～]/g, '-');
}

function sanitizeMarkdownBody(md) {
  return cleanTilde(md)
    .replace(/(?<!\!)\[\d+(?:\s*,\s*\d+)*\](?!\()/g, '')
    .replace(/\s*【\d+】/g, '')
    .replace(/^#\s+.*$/m, '')
    .replace(/^####+\s+(.+)$/gm, '**$1**')
    .replace(/\bultimate guide\b/gi, 'complete technical breakdown')
    .replace(/\bin the world of\b/gi, 'across')
    .replace(/\bin conclusion,?\s*/gi, '')
    .replace(/\belevate\b/gi, 'improve')
    .replace(/\btransform\b/gi, 'upgrade')
    .trim();
}

function escapeTomlString(str) {
  return cleanTilde(str)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function normalizeTaxonomyList(rawItems, existingList, fallbackList) {
  const exactMap = new Map();
  const looseMap = new Map();
  for (const item of existingList) {
    const exactKey = item.toLowerCase();
    if (!exactMap.has(exactKey)) exactMap.set(exactKey, item);
    if (!item.startsWith('-') && !item.endsWith('-')) {
      const looseKey = exactKey.replace(/[\s-]+/g, ' ').trim();
      if (looseKey && !looseMap.has(looseKey)) looseMap.set(looseKey, item);
    }
  }
  const arr = Array.isArray(rawItems)
    ? rawItems
    : String(rawItems || '').replace(/^[|]$/g, '').split(/[,，;\r\n]+/);
  const result = [];
  const seen = new Set();
  for (const raw of arr) {
    const cleaned = cleanTilde(raw)
      .replace(/^[-*•#\s]+/, '')
      .replace(/^["'`]+|["'`]+$/g, '')
      .trim();
    if (!cleaned || /^(?:none|n\/a|null)$/i.test(cleaned)) continue;
    const exactKey = cleaned.toLowerCase();
    const looseKey = exactKey.replace(/[\s-]+/g, ' ').trim();
    const normalized = exactMap.get(exactKey) || looseMap.get(looseKey) || cleaned;
    const dedupKey = normalized.toLowerCase();
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      result.push(normalized);
    }
  }
  return result.length > 0 ? result : fallbackList.slice();
}

function createPlaceholderImage(uniqueSlug) {
  const placeholderMatch = fs.readdirSync(IMAGES_DIR).find((f) => /^placeholder\.jpe?g$/i.test(f));
  if (!placeholderMatch) {
    throw new Error(`未在 ${IMAGES_DIR} 找到 placeholder.jpg，终止发布。`);
  }
  const imageFilename = `${uniqueSlug}.jpg`;
  const destPath = path.join(IMAGES_DIR, imageFilename);
  const cleanBuf = stripJpegExif(fs.readFileSync(path.join(IMAGES_DIR, placeholderMatch)));
  fs.writeFileSync(destPath, cleanBuf);
  const now = new Date();
  fs.utimesSync(destPath, now, now);
  console.log(`[占位封面] ${placeholderMatch} -> static/assets/image/${imageFilename}`);
  return imageFilename;
}

function cleanSingleLine(val) {
  return String(val || '')
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/\s*```$/g, '')
    .replace(/^["'“”`]+|["'“”`]+$/g, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsTemplateMarker(text) {
  const lower = String(text || '').toLowerCase();
  return TEMPLATE_MARKERS.some((marker) => lower.includes(marker));
}

// ================= 3. 调用公共网页版 Gemini 客户端与解析 =================
async function requestGeminiWeb(prompt, requiredMarker = '[[BODY]]') {
  const { requestGeminiWeb: sharedRequest } = await import('file:///D:/gemini-auto-polish/gemini-web-client.mjs');
  return await sharedRequest(prompt, requiredMarker, process.cwd());
}

function extractJsonObjectFallback(rawText) {
  let text = String(rawText || '').trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && (fenceMatch[1].includes('"content"') || fenceMatch[1].includes('"body"'))) {
    text = fenceMatch[1].trim();
  }

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const candidate = text.slice(firstBrace, lastBrace + 1);
      if (!containsTemplateMarker(candidate)) {
        return JSON.parse(candidate);
      }
    } catch (_) {}
  }

  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let j = i; j < text.length; j++) {
      const ch = text[j];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
      } else {
        if (ch === '"') inString = true;
        else if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            const candidate = text.slice(i, j + 1);
            if ((candidate.includes('"content"') || candidate.includes('"body"')) && candidate.includes('"title"')) {
              try {
                return JSON.parse(candidate);
              } catch (_) {}
            }
            break;
          }
        }
      }
    }
  }

  throw new Error('无法从回复中解析出有效正文内容');
}

function parseArticleResponse(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^\s*```(?:markdown|md|text|txt)?\s*\r?\n/i, '')
    .replace(/\r?\n```\s*$/g, '')
    .trim();

  // 主格式 [[KEY]]，同时兼容被 Markdown 吞字后的 =KEY= / ===KEY=== / @@KEY@@
  const headerRegex =
    /^[ \t]*(?:#+\s*)?(?:\*\*|__)?(?:\[\[\vert{}={1,3}\vert{}@@)\s*(TITLE\vert{}SLUG\vert{}DESCRIPTION\vert{}CATEGORIES\vert{}TAGS\vert{}IMAGE_PROMPT\vert{}BODY\vert{}CONTENT\vert{}END)\s*(?:\]\]|={1,3}|@@)(?:\*\*|__)?[ \t]*(.*)$/gim;

  const matches = [...cleaned.matchAll(headerRegex)];
  if (matches.length > 0) {
    const sections = {};
    for (let i = 0; i < matches.length; i++) {
      const key = matches[i][1].toUpperCase();
      if (key === 'END') break;
      const inlineVal = (matches[i][2] || '').trim();
      const contentStart = matches[i].index + matches[i][0].length;
      const contentEnd = i + 1 < matches.length ? matches[i + 1].index : cleaned.length;
      const blockVal = cleaned.slice(contentStart, contentEnd).trim();
      sections[key] = [inlineVal, blockVal].filter(Boolean).join('\n').trim();
    }

    const bodyText = (sections.BODY || sections.CONTENT || '')
      .replace(/\r?\n```\s*$/g, '')
      .trim();

    if (sections.TITLE && bodyText) {
      return {
        title: cleanSingleLine(sections.TITLE),
        slug: cleanSingleLine(sections.SLUG || ''),
        description: cleanSingleLine(sections.DESCRIPTION || ''),
        categories: sections.CATEGORIES || '',
        tags: sections.TAGS || '',
        imagePrompt: cleanSingleLine(sections.IMAGE_PROMPT || ''),
        content: bodyText,
      };
    }
  }

  // 兜底兼容：若模型偶发仍输出 JSON，自动解析
  const obj = extractJsonObjectFallback(cleaned);
  return {
    title: cleanSingleLine(obj.title),
    slug: cleanSingleLine(obj.slug || ''),
    description: cleanSingleLine(obj.description || obj.summary || ''),
    categories: obj.categories || '',
    tags: obj.tags || '',
    imagePrompt: cleanSingleLine(obj.imagePrompt || ''),
    content: String(obj.content || obj.body || '').trim(),
  };
}

// ================= 4. 构建写作提示词 =================
function buildPrompt(rawTitle, presetSlug, existingTitles) {
  const topicRule = rawTitle
    ? `Target Topic / Title: "${rawTitle}". Refine the title so the core keywords appear at the very beginning.`
    : `Choose a practical, high-intent commercial bamboo building material topic for ${SITE_DOMAIN} avoiding: [${existingTitles.slice(-25).join(' | ')}]. Place core keywords at the very beginning.`;

  const slugRule = presetSlug
    ? `Use this exact slug: "${presetSlug}".`
    : 'Generate a concise, lowercase hyphenated SEO slug based on the refined title.';

  return `
You are a senior English technical writer and GEO specialist writing a thorough, ~1,500-word English blog post for ${SITE_DOMAIN}.

${topicRule}
${slugRule}

Editorial Guidelines:
1. GEO Structure: Start with a clear conclusion-first opening paragraph, include verifiable technical parameters, and add 1 to 2 structured Markdown comparison or specification tables.
2. No Visible Outline: Plan your structure internally and start directly with the article body.
3. Clean Formatting: Omit citation brackets ([1], [2], [source], or footnotes) and avoid the tilde character (~) anywhere (write ranges as "15-40mm" or "15 to 40mm").
4. Heading Hierarchy: Avoid H1 (#) and H4 (####) inside the body. Use only H2 (##) and concise H3 (###) headings (under 48 characters).
5. Tone & Word Choice: Write in concrete, grounded prose without math formulas or clichés ("ultimate guide", "elevate", "transform", "in the world of", "in conclusion").
6. Categories & Tags:
   - Existing Categories: ${EXISTING_CATEGORIES.join(', ')}
   - Existing Tags: ${EXISTING_TAGS.join(', ')}
   - Select 1 to 2 categories and 3 to 5 tags, preferring exact spelling from the existing lists above.
7. Cover Image Prompt: Write one single-line English 16:9 commercial architectural cover photograph prompt matching the post (subtle YINAI brand signage allowed where natural). Do not embed images inside the body.

Output Format:
Reply in plain text using the exact section markers below (do not use JSON):

[[TITLE]]
Keyword-first article title here
[[SLUG]]
clean-seo-slug-here
[[DESCRIPTION]]
Concise 140-160 character factual SEO meta description
[[CATEGORIES]]
Bamboo
[[TAGS]]
Bamboo-Flooring, Building-Materials, Flooring-Specifications
[[IMAGE_PROMPT]]
Wide-angle 16:9 commercial architectural photograph illustrating the topic, subtle YINAI brand signage, crisp daylight, photorealistic
[[BODY]]
Full ~1,500-word Markdown body (no TOML frontmatter, no H1, no inline images, no tildes, with Markdown comparison tables)
[[END]]
`.trim();
}

function pushToGitHub(slug) {
  try {
    console.log('[Git] 正在提交并推送到 GitHub...');
    execSync('git add .', { stdio: 'inherit' });
    const status = execSync('git status --porcelain', { encoding: 'utf8' }).trim();
    if (status) execSync(`git commit -m "chore(blog): auto publish ${slug}"`, { stdio: 'inherit' });
    execSync(`git pull --rebase origin ${GIT_BRANCH}`, {
      stdio: 'inherit',
      timeout: 60000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' },
    });
    execSync(`git push origin ${GIT_BRANCH}`, {
      stdio: 'inherit',
      timeout: 60000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    console.log('[Git] 推送成功！');
  } catch (err) {
    console.error('[Git] 自动推送失败，可稍后手动推送：', err.message);
  }
}

// ================= 5. 主流程 =================
async function main() {
  if (!fs.existsSync(TITLES_FILE)) {
    throw new Error(`未找到队列文件: ${TITLES_FILE}`);
  }

  const titles = JSON.parse(fs.readFileSync(TITLES_FILE, 'utf-8'));
  const targetIndex = titles.findIndex(isTaskPending);
  if (targetIndex === -1) {
    console.log('[跳过] titles.json 中所有文章已发布完毕。');
    return;
  }

  const item = titles[targetIndex];
  const rawTitle = (item.title || item.topic || '').trim();
  const presetSlug = (item.slug || '').trim();
  const beijingDate = getBeijingIsoTime();
  const existingTitles = titles.filter((i) => !isTaskPending(i) && i.title).map((i) => i.title.trim());

  console.log(`[准备生成] ${SITE_HOST} | 标题: ${rawTitle || '自动选题'}`);
  const prompt = buildPrompt(rawTitle, presetSlug, existingTitles);

  let parsed = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      console.log(`[网页版 Gemini] 第 ${attempt}/2 次尝试...`);
      const rawText = await requestGeminiWeb(prompt, '[[BODY]]');
      const obj = parseArticleResponse(rawText);
      if (!obj.title || !obj.content || obj.content.trim().length < 500) {
        throw new Error(`返回内容缺少标题/正文或正文过短（实际长度: ${String(obj.content || '').trim().length}）`);
      }
      if (containsTemplateMarker(`${obj.title}\n${obj.slug}\n${obj.content}`)) {
        throw new Error('检测到模板占位词');
      }
      parsed = obj;
      break;
    } catch (err) {
      console.warn(`[网页版 Gemini] 第 ${attempt} 次失败: ${err.message}`);
      if (err.code === 'PREFLIGHT_FAILED' || err.code === 'QUOTA_LIMIT') {
        throw err;
      }
    }
  }
  if (!parsed) throw new Error('网页版 Gemini 生成失败，终止发布。');

  const finalTitle = cleanTilde(parsed.title.trim());
  const finalDesc = cleanTilde((parsed.description || finalTitle).trim());
  const finalCategories = normalizeTaxonomyList(parsed.categories, EXISTING_CATEGORIES, ['Bamboo']);
  const finalTags = normalizeTaxonomyList(parsed.tags, EXISTING_TAGS, ['Building-Materials']);
  const finalBody = sanitizeMarkdownBody(parsed.content);

  let imagePrompt = cleanTilde(cleanSingleLine(parsed.imagePrompt));
  if (!imagePrompt || imagePrompt.length < 20) {
    imagePrompt = `Wide-angle 16:9 commercial architectural photograph showcasing ${finalTitle}, natural daylight, crisp authentic bamboo texture, subtle YINAI brand signage, photorealistic`;
  }
  if (!imagePrompt.toLowerCase().includes('16:9')) {
    imagePrompt += ', 16:9 widescreen aspect ratio';
  }

  const baseSlug = slugify(presetSlug || parsed.slug || finalTitle) || `yinai-post-${Date.now()}`;
  let uniqueSlug = baseSlug;
  let outputPath = path.join(POSTS_DIR, `${uniqueSlug}.md`);
  let counter = 2;
  while (fs.existsSync(outputPath)) {
    uniqueSlug = `${baseSlug}-${counter}`;
    outputPath = path.join(POSTS_DIR, `${uniqueSlug}.md`);
    counter++;
  }

  const imageFilename = createPlaceholderImage(uniqueSlug);
  const publicImageUrl = IMAGE_PUBLIC_PREFIX + imageFilename;

  const tomlLines = [
    '+++',
    `date = '${beijingDate}'`,
    `title = "${escapeTomlString(finalTitle)}"`,
    `slug = '${uniqueSlug}'`,
    `description = "${escapeTomlString(finalDesc)}"`,
    `tags = [${finalTags.map((v) => `"${escapeTomlString(v)}"`).join(', ')}]`,
    `categories = [${finalCategories.map((v) => `"${escapeTomlString(v)}"`).join(', ')}]`,
    `image = "${publicImageUrl}"`,
    '+++',
    '',
    finalBody,
    '',
  ];
  fs.writeFileSync(outputPath, tomlLines.join('\n'), 'utf-8');
  console.log(`[博文已保存] content/post/${uniqueSlug}.md`);

  if (!fs.existsSync(IMAGE_PROMPTS_FILE)) {
    fs.writeFileSync(IMAGE_PROMPTS_FILE, `# Cover Image Prompts (${SITE_HOST})\n\n`, 'utf-8');
  }
  const promptEntry = [
    `## ${uniqueSlug}`,
    '',
    `- **Date**: ${beijingDate}`,
    `- **Title**: ${finalTitle}`,
    `- **Slug**: ${uniqueSlug}`,
    `- **Image Name**: ${imageFilename}`,
    `- **Save Path**: static/assets/image/${imageFilename}`,
    '- **Aspect Ratio**: 16:9',
    '- **Auto-Gen Source**: placeholder.jpg',
    '- **Prompt (English)**:',
    '',
    `> ${imagePrompt}`,
    '',
    '---',
    '',
  ].join('\n');
  fs.appendFileSync(IMAGE_PROMPTS_FILE, promptEntry, 'utf-8');

  const usedModel = 'gemini-web-account';
  const fullUrl = SITE_DOMAIN + POST_URL_PREFIX + uniqueSlug + '/';
  titles[targetIndex] = {
    ...item,
    title: finalTitle,
    slug: uniqueSlug,
    published: true,
    model: usedModel,
    image: publicImageUrl,
    imageSource: 'placeholder.jpg',
    imagePrompt,
    publishedAt: beijingDate,
    url: fullUrl,
  };
  fs.writeFileSync(TITLES_FILE, JSON.stringify(titles, null, 2) + '\n', 'utf-8');
  console.log(`[队列已更新] ${path.basename(TITLES_FILE)} 已标记 published: true | ${fullUrl}`);

  if (AUTO_GIT_PUSH) pushToGitHub(uniqueSlug);
}

main().catch((err) => {
  console.error('[致命错误]', err);
  process.exit(1);
});
