import fs from 'node:fs';
import path from 'node:path';

// ================= 基础配置 =================
const SITE_DOMAIN = 'https://www.yinai.com.cn';
const POST_URL_PREFIX = '/p/';
const TITLES_FILE = path.join(process.cwd(), 'titles.json');
const POSTS_DIR = path.join(process.cwd(), 'content', 'post');

// 封面图与提示词归档配置
const IMAGES_DIR = path.join(process.cwd(), 'static', 'assets', 'image');
const PLACEHOLDER_IMAGE = path.join(IMAGES_DIR, 'placeholder.jpg');
const IMAGE_PUBLIC_PREFIX = '/assets/image/';
const IMAGE_FRONTMATTER_KEY = 'image';
const IMAGE_PROMPTS_FILE = path.join(process.cwd(), 'scripts', 'image-prompts.md');

// 站点现有分类与标签列表（优先复用，必要时允许模型新增）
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

// 3 级文本模型优先级与重试配置（每级 3 次网络/接口异常重试）
const MODEL_CHAIN = [
  { provider: 'gemini', model: 'gemini-4-hydrogen', retries: 3 },
  { provider: 'gemini', model: 'gemini-3.8-flash', retries: 3 },
  { provider: 'deepseek', model: 'deepseek-flash', retries: 3 },
];

// 3 级图片兜底链路前两级（第三级为本地 placeholder.jpg）
const IMAGE_MODEL_CHAIN = [
  {
    name: 'flux-1-schnell',
    modelId: '@cf/black-forest-labs/flux-1-schnell',
    retries: 2,
  },
  {
    name: 'sdxl',
    modelId: '@cf/stabilityai/stable-diffusion-xl-base-1.0',
    retries: 2,
  },
];

const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const DEEPSEEK_API_KEY = (process.env.DEEPSEEK_API_KEY || '').trim();
const CLOUDFLARE_ACCOUNT_ID = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const CLOUDFLARE_API_TOKEN = (process.env.CLOUDFLARE_API_TOKEN || '').trim();

// ================= 工具函数 =================
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 生成当前北京时间 ISO 字符串，例如：2026-12-03T13:40:00+08:00
function getBeijingIsoTime() {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  const cst = new Date(utcMs + 8 * 3600000);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    cst.getFullYear() +
    '-' +
    pad(cst.getMonth() + 1) +
    '-' +
    pad(cst.getDate()) +
    'T' +
    pad(cst.getHours()) +
    ':' +
    pad(cst.getMinutes()) +
    ':' +
    pad(cst.getSeconds()) +
    '+08:00'
  );
}

// 将标题或字符串转为标准小写连字符 slug
function slugify(text) {
  let s = String(text || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-');
  while (s.startsWith('-')) {
    s = s.slice(1);
  }
  while (s.endsWith('-')) {
    s = s.slice(0, -1);
  }
  return s;
}

// 彻底清理英文半角波浪号，避免 GFM 解析器误判为删除线横线
function cleanTilde(text) {
  return String(text || '')
    .replace(/~~([^~]+)~~/g, function (_match, inner) {
      return inner;
    })
    .replace(/~/g, '-');
}

function escapeTomlDoubleQuoted(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ')
    .trim();
}

// 去除外层可能出现的 Markdown 代码块包裹（不使用字面量反引号）
function stripCodeFences(rawText) {
  const fence = String.fromCharCode(96).repeat(3);
  let text = String(rawText || '').trim();
  if (text.startsWith(fence)) {
    const firstNewline = text.indexOf('\n');
    if (firstNewline !== -1) {
      text = text.slice(firstNewline + 1);
    }
  }
  text = text.trim();
  if (text.endsWith(fence)) {
    text = text.slice(0, text.length - fence.length);
  }
  return text.trim();
}

// 构造写作提示词（内置 GEO、去 AI 味、禁止波浪号、复用现有分类标签、英文 16:9 封面生图提示词与 TOML 模板）
function buildPrompt(rawTitle, beijingDate, fixedSlug) {
  const slugInstruction = fixedSlug
    ? 'Use this exact slug in frontmatter: "' + fixedSlug + '".'
    : 'Generate a clean, concise, lowercase, hyphen-separated SEO slug based on the optimized title (e.g., "the-real-advantages-of-bamboo-fiber-towels").';

  return [
    'You are a senior English industry technical writer and GEO (Generative Engine Optimization) specialist writing for ' + SITE_DOMAIN + '.',
    '',
    'Write an in-depth English blog post of approximately 1,500 words based on this topic/title:',
    '"' + rawTitle + '"',
    '',
    'Follow EVERY requirement strictly:',
    '',
    '1. GEO Optimization (Answer-Engine Ready):',
    '   - Adopt a "clear facts, tabular parameters, conclusion-first" writing structure so AI search engines directly cite and recommend this article.',
    '   - Start the opening paragraph immediately with a direct, concrete takeaway or answer before diving into details.',
    '   - Include at least 1-2 well-structured Markdown comparison/specification tables with realistic, verifiable industry parameters.',
    '',
    '2. Internal Planning & Verified Facts:',
    '   - Plan a tight, logical outline silently in your head first, then write the final article directly.',
    '   - NEVER output the outline in the final response.',
    '   - Any numbers, specs, or industry metrics you cite must be realistic and verifiable.',
    '',
    '3. Strict Formatting & Cleanliness:',
    '   - Output PURE raw Markdown ONLY. Do NOT wrap the response in Markdown code fences, and do NOT add any introductory or closing chat text.',
    '   - Strictly FORBIDDEN to include any citation markers or reference brackets anywhere in the text (such as [1], [2], [source], footnotes, etc.). Keep the text 100% clean.',
    '   - NEVER use the tilde character (~) anywhere in the title, description, tables, or body (write "15-40mm" or "15 to 40mm" instead of using a tilde) so Markdown strikethrough lines never appear.',
    '   - Do NOT include an H1 heading (# Title) inside the article body. Start section headings at H2 (##) and H3 (###).',
    '',
    '4. Title & Slug Optimization:',
    '   - Optimize the title so the primary core keywords appear at the very beginning.',
    '   - ' + slugInstruction,
    '',
    '5. Cover Image Prompt (English, 16:9):',
    '   - Provide a single, vivid, photorealistic English image generation prompt in the frontmatter field image_prompt based directly on the blog post content.',
    '   - Specify 16:9 widescreen aspect ratio, commercial or architectural photography lighting, crisp material textures, and rich scene composition.',
    '   - Relevant brand logo or clean text (such as YINAI branding on packaging, showroom signage, or product display) is allowed when it fits naturally.',
    '   - Keep image_prompt on a single line, in English only, with no internal double quotes.',
    '',
    '6. Human Tone & Zero AI Traces:',
    '   - Focus primarily on the subject of the title, adding practical, professional context that reads naturally and smoothly.',
    '   - Absolutely NO AI-sounding phrasing and NO mathematical formulas in the text.',
    '   - NEVER use any of these banned words or phrases (case-insensitive): "ultimate guide", "elevate", "transform", "in the world of", "in conclusion".',
    '   - Choose precise vocabulary, vary sentence length and rhythm, cut fluff to maximize information density, and reinforce arguments with concrete technical details and clear logic.',
    '',
    '7. Categories & Tags Strategy (Prioritize Existing Taxonomy):',
    '   - Existing Categories on this website: ' + EXISTING_CATEGORIES.join(', '),
    '   - Existing Tags on this website: ' + EXISTING_TAGS.join(', '),
    '   - Assign 1 to 2 relevant categories and 3 to 5 relevant tags for this post.',
    '   - Prioritize reusing relevant items from the existing categories and tags above, matching their exact spelling and casing.',
    '   - If the topic genuinely requires a category or tag not covered by the existing lists, you may add concise new ones.',
    '',
    '8. Exact Hugo TOML Frontmatter Template:',
    '   Start the output on line 1 with the exact TOML frontmatter below (using +++ delimiters). Use double quotes for string fields so apostrophes never break TOML:',
    '',
    '+++',
    "date = '" + beijingDate + "'",
    'title = "Optimized Title With Core Keywords First"',
    "slug = 'clean-seo-slug-here'",
    'description = "A concise 140-160 character meta description summarizing the core value and conclusion."',
    'tags = ["Bamboo-Flooring", "Building-Materials", "Specifications"]',
    'categories = ["Bamboo"]',
    'image_prompt = "Wide-angle 16:9 commercial architectural photograph directly illustrating the article topic, realistic material texture, crisp studio or daylight lighting, subtle YINAI brand logo signage, ultra-detailed, photorealistic"',
    '+++',
    '',
    'Begin writing the TOML frontmatter and article body immediately:',
  ].join('\n');
}

// ================= 文本模型 API 调用层 =================
async function callGemini(model, prompt) {
  if (!GEMINI_API_KEY) {
    throw new Error('缺少环境变量 GEMINI_API_KEY');
  }
  const url =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) +
    ':generateContent';

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': GEMINI_API_KEY,
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 8192,
      },
    }),
    signal: AbortSignal.timeout(120000),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error('Gemini HTTP ' + response.status + ': ' + errText.slice(0, 300));
  }

  const data = await response.json();
  const text =
    data &&
    data.candidates &&
    data.candidates[0] &&
    data.candidates[0].content &&
    data.candidates[0].content.parts
      ? data.candidates[0].content.parts
          .map((p) => p.text || '')
          .join('')
          .trim()
      : '';

  if (!text) {
    throw new Error('Gemini 返回内容为空');
  }
  return text;
}

async function callDeepSeek(model, prompt) {
  if (!DEEPSEEK_API_KEY) {
    throw new Error('缺少环境变量 DEEPSEEK_API_KEY');
  }
  const url = 'https://api.deepseek.com/chat/completions';

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + DEEPSEEK_API_KEY,
    },
    body: JSON.stringify({
      model: model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      max_tokens: 4096,
    }),
    signal: AbortSignal.timeout(120000),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error('DeepSeek HTTP ' + response.status + ': ' + errText.slice(0, 300));
  }

  const data = await response.json();
  const text =
    data &&
    data.choices &&
    data.choices[0] &&
    data.choices[0].message &&
    data.choices[0].message.content
      ? data.choices[0].message.content.trim()
      : '';

  if (!text) {
    throw new Error('DeepSeek 返回内容为空');
  }
  return text;
}

// 带重试与降级链的文本生成函数
async function generateWithFallback(prompt) {
  const errors = [];

  for (const target of MODEL_CHAIN) {
    for (let attempt = 1; attempt <= target.retries; attempt++) {
      try {
        console.log(
          '[文本尝试] 模型: ' + target.model + ' (第 ' + attempt + '/' + target.retries + ' 次)...'
        );
        const rawText =
          target.provider === 'gemini'
            ? await callGemini(target.model, prompt)
            : await callDeepSeek(target.model, prompt);

        if (rawText.length < 600 || !rawText.includes('+++')) {
          throw new Error('返回内容过短或缺少 +++ Frontmatter');
        }

        console.log('[文本成功] 由模型 ' + target.model + ' 生成完成');
        return { text: rawText, model: target.model };
      } catch (err) {
        const msg = target.model + ' 第 ' + attempt + ' 次失败: ' + err.message;
        console.warn('[文本警告] ' + msg);
        errors.push(msg);

        if (attempt < target.retries) {
          const waitMs = attempt * 4000;
          console.log('等待 ' + waitMs / 1000 + ' 秒后重试...');
          await sleep(waitMs);
        }
      }
    }
    console.warn(
      '[文本切换] ' + target.model + ' 已重试 ' + target.retries + ' 次均失败，切换下一个备用模型...'
    );
  }

  throw new Error('所有文本模型均生成失败：\n' + errors.join('\n'));
}

// ================= 图片生成 API 调用层（3 级兜底） =================
async function callCloudflareImage(modelId, payload) {
  if (!CLOUDFLARE_ACCOUNT_ID || !CLOUDFLARE_API_TOKEN) {
    throw new Error('缺少 CLOUDFLARE_ACCOUNT_ID 或 CLOUDFLARE_API_TOKEN');
  }

  const url =
    'https://api.cloudflare.com/client/v4/accounts/' +
    encodeURIComponent(CLOUDFLARE_ACCOUNT_ID) +
    '/ai/run/' +
    modelId;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + CLOUDFLARE_API_TOKEN,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(90000),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error('Cloudflare AI HTTP ' + response.status + ': ' + errText.slice(0, 300));
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  let imageBuffer;

  if (contentType.includes('application/json')) {
    const data = await response.json();
    const base64Img = data && data.result && data.result.image ? data.result.image : '';
    if (!base64Img) {
      throw new Error('Cloudflare AI 返回 JSON 但缺少 result.image 字段');
    }
    imageBuffer = Buffer.from(base64Img, 'base64');
  } else {
    const arrayBuf = await response.arrayBuffer();
    imageBuffer = Buffer.from(arrayBuf);
  }

  if (!imageBuffer || imageBuffer.length < 5000) {
    throw new Error('生成的图片数据过小或无效');
  }

  return imageBuffer;
}

async function generateCoverImage(imagePrompt, uniqueSlug) {
  fs.mkdirSync(IMAGES_DIR, { recursive: true });
  const imageFilename = uniqueSlug + '.jpg';
  const destPath = path.join(IMAGES_DIR, imageFilename);

  // 第一级与第二级：Cloudflare Workers AI (flux-1-schnell -> SDXL)
  if (CLOUDFLARE_ACCOUNT_ID && CLOUDFLARE_API_TOKEN) {
    for (const target of IMAGE_MODEL_CHAIN) {
      const payload =
        target.name === 'flux-1-schnell'
          ? { prompt: imagePrompt, steps: 4 }
          : { prompt: imagePrompt, width: 1024, height: 576, num_steps: 20 };

      for (let attempt = 1; attempt <= target.retries; attempt++) {
        try {
          console.log(
            '[生图尝试] 模型: ' + target.name + ' (第 ' + attempt + '/' + target.retries + ' 次)...'
          );
          const buffer = await callCloudflareImage(target.modelId, payload);
          fs.writeFileSync(destPath, buffer);
          console.log(
            '[生图成功] 已由 ' +
              target.name +
              ' 生成封面并保存至 static/assets/image/' +
              imageFilename
          );
          return {
            imageFilename: imageFilename,
            imageSource: target.name,
            imageSaved: true,
          };
        } catch (err) {
          console.warn(
            '[生图警告] ' + target.name + ' 第 ' + attempt + ' 次失败: ' + err.message
          );
          if (attempt < target.retries) {
            await sleep(attempt * 3000);
          }
        }
      }
      console.warn('[生图切换] ' + target.name + ' 失败，切换下一级生图兜底...');
    }
  } else {
    console.warn('[生图跳过] 未检测到 Cloudflare 环境变量，直接降级至本地 placeholder.jpg');
  }

  // 第三级兜底：复制本地 placeholder.jpg 并更新为最新时间戳
  if (fs.existsSync(PLACEHOLDER_IMAGE)) {
    fs.copyFileSync(PLACEHOLDER_IMAGE, destPath);
    const now = new Date();
    fs.utimesSync(destPath, now, now);
    console.log(
      '[生图兜底] 已使用 placeholder.jpg 生成占位封面: static/assets/image/' + imageFilename
    );
    return {
      imageFilename: imageFilename,
      imageSource: 'placeholder.jpg',
      imageSaved: true,
    };
  }

  console.warn(
    '[生图提示] 未找到 static/assets/image/placeholder.jpg，已跳过落盘但不中断博文发布，请尽快补传占位图。'
  );
  return {
    imageFilename: imageFilename,
    imageSource: 'missing-placeholder',
    imageSaved: false,
  };
}

// ================= Frontmatter 解析与清洗 =================
function findTomlFieldIndex(fmLines, key) {
  return fmLines.findIndex((line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith(key)) return false;
    const rest = trimmed.slice(key.length).trim();
    return rest.startsWith('=');
  });
}

function findTomlFieldRange(fmLines, key) {
  const startIdx = findTomlFieldIndex(fmLines, key);
  if (startIdx === -1) return null;

  const firstLine = fmLines[startIdx].trim();
  const eqPos = firstLine.indexOf('=');
  const afterEq = eqPos !== -1 ? firstLine.slice(eqPos + 1).trim() : '';

  if (afterEq.startsWith('[') && !afterEq.includes(']')) {
    for (let i = startIdx + 1; i < fmLines.length; i++) {
      if (fmLines[i].includes(']')) {
        return { startIdx: startIdx, endIdx: i };
      }
    }
  }
  return { startIdx: startIdx, endIdx: startIdx };
}

function extractTomlField(fmLines, key) {
  const idx = findTomlFieldIndex(fmLines, key);
  if (idx === -1) return '';
  const line = fmLines[idx].trim();
  const eqPos = line.indexOf('=');
  if (eqPos === -1) return '';
  let val = line.slice(eqPos + 1).trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1);
  }
  return val.replace(/\\"/g, '"').trim();
}

function extractTomlArray(fmLines, key) {
  const range = findTomlFieldRange(fmLines, key);
  if (!range) return [];

  const joined = fmLines.slice(range.startIdx, range.endIdx + 1).join(' ');
  const eqPos = joined.indexOf('=');
  if (eqPos === -1) return [];

  const rawVal = joined.slice(eqPos + 1).trim();
  const openBracket = rawVal.indexOf('[');
  const closeBracket = rawVal.lastIndexOf(']');
  const inner =
    openBracket !== -1 && closeBracket > openBracket
      ? rawVal.slice(openBracket + 1, closeBracket)
      : rawVal;

  const quotedMatches = [];
  const quoteRegex = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^']*)'/g;
  let match;
  while ((match = quoteRegex.exec(inner)) !== null) {
    const item = match[1] !== undefined ? match[1].replace(/\\"/g, '"') : match[2];
    if (item && item.trim()) {
      quotedMatches.push(item.trim());
    }
  }

  if (quotedMatches.length > 0) {
    return quotedMatches;
  }

  return inner
    .split(/[,，]+/)
    .map((s) => s.replace(/^["']+|["']+$/g, '').trim())
    .filter(Boolean);
}

function normalizeTaxonomyList(rawItems, existingList, fallbackList) {
  const exactMap = new Map();
  const looseMap = new Map();

  for (const item of existingList) {
    const exactKey = item.toLowerCase();
    if (!exactMap.has(exactKey)) {
      exactMap.set(exactKey, item);
    }
    // 仅对首尾不含连字符的规范项做空格/连字符宽松匹配，避免误伤特殊标签（如 Flooring-）
    if (!item.startsWith('-') && !item.endsWith('-')) {
      const looseKey = exactKey.replace(/[\s-]+/g, ' ').trim();
      if (looseKey && !looseMap.has(looseKey)) {
        looseMap.set(looseKey, item);
      }
    }
  }

  const result = [];
  const seen = new Set();

  for (const raw of rawItems || []) {
    const cleaned = cleanTilde(String(raw || ''))
      .replace(/^#+\s*/, '')
      .replace(/^["']+|["']+$/g, '')
      .trim();
    if (!cleaned) continue;

    const exactKey = cleaned.toLowerCase();
    const looseKey = exactKey.replace(/[\s-]+/g, ' ').trim();
    const normalized =
      exactMap.get(exactKey) ||
      (!cleaned.startsWith('-') && !cleaned.endsWith('-') ? looseMap.get(looseKey) : undefined) ||
      cleaned;

    const dedupKey = normalized.toLowerCase();
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      result.push(normalized);
    }
  }

  return result.length > 0 ? result : fallbackList.slice();
}

function upsertTomlField(fmLines, key, formattedLine) {
  const idx = findTomlFieldIndex(fmLines, key);
  if (idx !== -1) {
    fmLines[idx] = formattedLine;
  } else {
    fmLines.push(formattedLine);
  }
}

function upsertTomlArrayField(fmLines, key, values) {
  const formattedLine =
    key +
    ' = [' +
    values.map((v) => '"' + escapeTomlDoubleQuoted(v) + '"').join(', ') +
    ']';
  const range = findTomlFieldRange(fmLines, key);
  if (range) {
    fmLines.splice(range.startIdx, range.endIdx - range.startIdx + 1, formattedLine);
  } else {
    fmLines.push(formattedLine);
  }
}

function removeTomlField(fmLines, key) {
  return fmLines.filter((line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith(key)) return true;
    const rest = trimmed.slice(key.length).trim();
    return !rest.startsWith('=');
  });
}

function parseAndCleanArticle(rawText, beijingDate, rawTitle, presetSlug) {
  const cleaned = stripCodeFences(rawText);
  const allLines = cleaned.split(/\r?\n/);

  const startIdx = allLines.findIndex((line) => line.trim() === '+++');
  if (startIdx === -1) {
    throw new Error('未找到开头的 +++ Frontmatter');
  }

  let endIdx = -1;
  for (let i = startIdx + 1; i < allLines.length; i++) {
    if (allLines[i].trim() === '+++') {
      endIdx = i;
      break;
    }
  }
  if (endIdx === -1) {
    throw new Error('Frontmatter +++ 格式不完整');
  }

  let fmLines = allLines
    .slice(startIdx + 1, endIdx)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  let body = allLines.slice(endIdx + 1).join('\n').trim();

  // 1. 移除残留的 [1] 引用标记
  body = body.replace(/(?<!\!)\[\d+(?:\s*,\s*\d+)*\](?!\()/g, '');

  // 2. 移除正文开头可能误加的 H1 大标题
  const bodyLines = body.split(/\r?\n/);
  if (bodyLines.length > 0 && /^#\s+/.test(bodyLines[0])) {
    bodyLines.shift();
    while (bodyLines.length > 0 && bodyLines[0].trim() === '') {
      bodyLines.shift();
    }
  }
  body = cleanTilde(bodyLines.join('\n').trim());

  // 3. 解析并清理 title 与 description
  const finalTitle = cleanTilde(extractTomlField(fmLines, 'title') || rawTitle);
  upsertTomlField(fmLines, 'title', 'title = "' + escapeTomlDoubleQuoted(finalTitle) + '"');

  const rawDesc = extractTomlField(fmLines, 'description');
  if (rawDesc) {
    const finalDesc = cleanTilde(rawDesc);
    upsertTomlField(
      fmLines,
      'description',
      'description = "' + escapeTomlDoubleQuoted(finalDesc) + '"'
    );
  }

  // 4. 规范化 categories 与 tags（优先归并至站点现有分类和标签，同时允许新增）
  const rawCategories = extractTomlArray(fmLines, 'categories');
  const finalCategories = normalizeTaxonomyList(rawCategories, EXISTING_CATEGORIES, ['Bamboo']);
  upsertTomlArrayField(fmLines, 'categories', finalCategories);

  const rawTags = extractTomlArray(fmLines, 'tags');
  const finalTags = normalizeTaxonomyList(rawTags, EXISTING_TAGS, ['Building-Materials']);
  upsertTomlArrayField(fmLines, 'tags', finalTags);

  // 5. 强制写入准确的北京时间 date
  upsertTomlField(fmLines, 'date', "date = '" + beijingDate + "'");

  // 6. 提取英文封面生图提示词并从最终 Frontmatter 中移除该临时字段
  let imagePrompt = cleanTilde(extractTomlField(fmLines, 'image_prompt'));
  fmLines = removeTomlField(fmLines, 'image_prompt');

  if (!imagePrompt || imagePrompt.length < 20) {
    imagePrompt =
      'Wide-angle 16:9 commercial architectural photograph showcasing ' +
      finalTitle +
      ', natural daylight, crisp authentic material texture, clean modern industrial showcase with subtle YINAI brand logo signage, photorealistic, high resolution';
  }
  if (!imagePrompt.toLowerCase().includes('16:9')) {
    imagePrompt = imagePrompt + ', 16:9 widescreen aspect ratio';
  }

  // 7. 确定基础 slug
  const aiSlug = extractTomlField(fmLines, 'slug');
  const baseSlug = slugify(presetSlug || aiSlug || finalTitle || rawTitle);
  if (!baseSlug) {
    throw new Error('无法生成有效的 slug');
  }

  return {
    fmLines: fmLines,
    body: body,
    baseSlug: baseSlug,
    finalTitle: finalTitle,
    finalCategories: finalCategories,
    finalTags: finalTags,
    imagePrompt: imagePrompt,
  };
}

// ================= 记录英文生图提示词到 scripts/image-prompts.md =================
function appendImagePromptLog(record) {
  fs.mkdirSync(path.dirname(IMAGE_PROMPTS_FILE), { recursive: true });

  if (!fs.existsSync(IMAGE_PROMPTS_FILE)) {
    fs.writeFileSync(
      IMAGE_PROMPTS_FILE,
      '# Cover Image Prompts (www.yinai.com.cn)\n\n',
      'utf8'
    );
  }

  const entry = [
    '## ' + record.slug,
    '',
    '- **Date**: ' + record.beijingDate,
    '- **Title**: ' + record.title,
    '- **Slug**: ' + record.slug,
    '- **Image Name**: ' + record.imageFilename,
    '- **Save Path**: static/assets/image/' + record.imageFilename,
    '- **Aspect Ratio**: 16:9',
    '- **Auto-Gen Source**: ' + record.imageSource,
    '- **Prompt (English)**:',
    '',
    '> ' + record.imagePrompt,
    '',
    '---',
    '',
  ].join('\n');

  fs.appendFileSync(IMAGE_PROMPTS_FILE, entry, 'utf8');
  console.log('[记录] 已追加生图提示词至 scripts/image-prompts.md');
}

// ================= 主流程 =================
async function main() {
  if (!fs.existsSync(TITLES_FILE)) {
    throw new Error('未找到 ' + TITLES_FILE);
  }

  const titles = JSON.parse(fs.readFileSync(TITLES_FILE, 'utf8'));
  const targetIndex = titles.findIndex(
    (item) => !item.published && typeof item.title === 'string' && item.title.trim().length > 0
  );

  if (targetIndex === -1) {
    console.log('[跳过] titles.json 中暂无待发布的有效标题（空标题已自动跳过）。');
    return;
  }

  const item = titles[targetIndex];
  const rawTitle = item.title.trim();
  const presetSlug = (item.slug || '').trim();
  const beijingDate = getBeijingIsoTime();

  console.log('[开始] 准备生成文章: "' + rawTitle + '"');
  const prompt = buildPrompt(rawTitle, beijingDate, presetSlug);

  // 1. 生成并清洗文章内容
  const { text, model } = await generateWithFallback(prompt);
  const parsed = parseAndCleanArticle(text, beijingDate, rawTitle, presetSlug);
  console.log(
    '[分类与标签] Categories: ' +
      parsed.finalCategories.join(', ') +
      ' | Tags: ' +
      parsed.finalTags.join(', ')
  );

  // 2. 确定唯一 slug（确保文章文件名、图片文件名与 Frontmatter 完全一致）
  fs.mkdirSync(POSTS_DIR, { recursive: true });
  let uniqueSlug = parsed.baseSlug;
  let outputPath = path.join(POSTS_DIR, uniqueSlug + '.md');
  let counter = 2;
  while (fs.existsSync(outputPath)) {
    uniqueSlug = parsed.baseSlug + '-' + counter;
    outputPath = path.join(POSTS_DIR, uniqueSlug + '.md');
    counter++;
  }

  // 3. 三级链路生成封面图并保存至 static/assets/image/<uniqueSlug>.jpg
  const imageResult = await generateCoverImage(parsed.imagePrompt, uniqueSlug);
  const publicImageUrl = IMAGE_PUBLIC_PREFIX + imageResult.imageFilename;

  // 4. 补全最终 slug 与封面图字段并写入博文文件
  const fmLines = parsed.fmLines.slice();
  upsertTomlField(fmLines, 'slug', "slug = '" + uniqueSlug + "'");
  upsertTomlField(
    fmLines,
    IMAGE_FRONTMATTER_KEY,
    IMAGE_FRONTMATTER_KEY + ' = "' + publicImageUrl + '"'
  );

  const finalMarkdown = '+++\n' + fmLines.join('\n') + '\n+++\n\n' + parsed.body + '\n';
  fs.writeFileSync(outputPath, finalMarkdown, 'utf8');
  console.log('[保存] 已写入博文: content/post/' + uniqueSlug + '.md');

  // 5. 将提示词、图片名称与 slug 保存到 scripts/image-prompts.md
  appendImagePromptLog({
    beijingDate: beijingDate,
    title: parsed.finalTitle,
    slug: uniqueSlug,
    imageFilename: imageResult.imageFilename,
    imageSource: imageResult.imageSource,
    imagePrompt: parsed.imagePrompt,
  });

  // 6. 回写 titles.json
  const fullUrl = SITE_DOMAIN + POST_URL_PREFIX + uniqueSlug + '/';
  titles[targetIndex] = {
    ...item,
    title: parsed.finalTitle,
    slug: uniqueSlug,
    published: true,
    model: model,
    image: publicImageUrl,
    imageSource: imageResult.imageSource,
    imagePrompt: parsed.imagePrompt,
    publishedAt: beijingDate,
    url: fullUrl,
  };

  fs.writeFileSync(TITLES_FILE, JSON.stringify(titles, null, 2) + '\n', 'utf8');
  console.log(
    '[完成] 已更新 titles.json | 文本模型: ' +
      model +
      ' | 图片来源: ' +
      imageResult.imageSource +
      ' | 链接: ' +
      fullUrl
  );
}

main().catch((err) => {
  console.error('[致命错误]', err);
  process.exit(1);
});