import fs from 'node:fs';
import path from 'node:path';

// ================= 基础配置 =================
const SITE_DOMAIN = 'https://www.yinai.com.cn';
const POST_URL_PREFIX = '/p/';
const TITLES_FILE = path.join(process.cwd(), 'titles.json');
const POSTS_DIR = path.join(process.cwd(), 'content', 'post');

// 模型优先级与重试配置（每级 3 次网络/接口异常重试）
const MODEL_CHAIN = [
  { provider: 'gemini', model: 'gemini-4-hydrogen', retries: 3 },
  { provider: 'gemini', model: 'gemini-3.8-flash', retries: 3 },
  { provider: 'deepseek', model: 'deepseek-flash', retries: 3 },
];

const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const DEEPSEEK_API_KEY = (process.env.DEEPSEEK_API_KEY || '').trim();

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
  return `${cst.getFullYear()}-${pad(cst.getMonth() + 1)}-${pad(cst.getDate())}T${pad(cst.getHours())}:${pad(cst.getMinutes())}:${pad(cst.getSeconds())}+08:00`;
}

// 将标题或字符串转为标准小写连字符 slug
function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

// 构造写作提示词（已内置你的全部 GEO、去 AI 味与 Frontmatter 要求）
function buildPrompt(rawTitle, beijingDate, fixedSlug) {
  const slugInstruction = fixedSlug
    ? `Use this exact slug in frontmatter: "${fixedSlug}".`
    : `Generate a clean, concise, lowercase, hyphen-separated SEO slug based on the optimized title (e.g., "the-real-advantages-of-bamboo-fiber-towels").`;

  return `You are a senior English industry technical writer and GEO (Generative Engine Optimization) specialist writing for ${SITE_DOMAIN}.

Write an in-depth English blog post of approximately 1,500 words based on this topic/title:
"${rawTitle}"

Follow EVERY requirement strictly:

1. GEO Optimization (Answer-Engine Ready):
   - Adopt a "clear facts, tabular parameters, conclusion-first" (事实清晰、参数表格化、结论前置) writing structure so AI search engines directly cite and recommend this article.
   - Start the opening paragraph immediately with a direct, concrete takeaway or answer before diving into details.
   - Include at least 1–2 well-structured Markdown comparison/specification tables with realistic, verifiable industry parameters.

2. Internal Planning & Verified Facts:
   - Plan a tight, logical outline silently in your head first, then write the final article directly.
   - NEVER output the outline in the final response.
   - Any numbers, specs, or industry metrics you cite must be realistic and verifiable.

3. Strict Formatting & Cleanliness:
   - Output PURE raw Markdown ONLY. Do NOT wrap the response in \`\`\`markdown code fences, and do NOT add any introductory or closing chat text.
   - Strictly FORBIDDEN to include any citation markers or reference brackets anywhere in the text (such as [1], [2], [source], footnotes, etc.). Keep the text 100% clean.
   - Do NOT include an H1 heading (# Title) inside the article body. Start section headings at H2 (##) and H3 (###).

4. Title & Slug Optimization:
   - Optimize the title so the primary core keywords appear at the very beginning.
   - ${slugInstruction}

5. Human Tone & Zero AI Traces:
   - Focus primarily on the title's subject, adding practical, professional context that reads naturally and smoothly.
   - Absolutely NO AI-sounding phrasing and NO mathematical formulas in the text.
   - NEVER use any of these banned words or phrases (case-insensitive): "ultimate guide", "elevate", "transform", "today's", "in the world of", "in conclusion".
   - Choose precise vocabulary, vary sentence length and rhythm, cut fluff to maximize information density, and reinforce arguments with concrete technical details and clear logic.

6. Exact Hugo TOML Frontmatter Template:
   Start the output on line 1 with the exact TOML frontmatter below (using +++ delimiters). Use double quotes if a title contains an apostrophe so TOML remains valid:

+++
date = '${beijingDate}'
title = 'Optimized Title With Core Keywords First'
slug = 'clean-seo-slug-here'
description = "A concise 140-160 character meta description summarizing the core value and conclusion."
tags = ["tag-one", "tag-two"]
categories = ["main-category"]
+++

Begin writing the TOML frontmatter and article body immediately:`;
}

// ================= API 调用层 =================
async function callGemini(model, prompt) {
  if (!GEMINI_API_KEY) {
    throw new Error('缺少环境变量 GEMINI_API_KEY');
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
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
    throw new Error(`Gemini HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts
    ?.map((p) => p.text || '')
    .join('')
    .trim();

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
      Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      max_tokens: 4096,
    }),
    signal: AbortSignal.timeout(120000),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`DeepSeek HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) {
    throw new Error('DeepSeek 返回内容为空');
  }
  return text;
}

// 带重试与降级链的生成函数
async function generateWithFallback(prompt) {
  const errors = [];

  for (const target of MODEL_CHAIN) {
    for (let attempt = 1; attempt <= target.retries; attempt++) {
      try {
        console.log(`[尝试] 模型: ${target.model} (第 ${attempt}/${target.retries} 次)...`);
        const rawText =
          target.provider === 'gemini'
            ? await callGemini(target.model, prompt)
            : await callDeepSeek(target.model, prompt);

        if (rawText.length < 600 || !rawText.includes('+++')) {
          throw new Error('返回内容过短或缺少 +++ Frontmatter');
        }

        console.log(`[成功] 由模型 ${target.model} 生成完成`);
        return { text: rawText, model: target.model };
      } catch (err) {
        const msg = `${target.model} 第 ${attempt} 次失败: ${err.message}`;
        console.warn(`[警告] ${msg}`);
        errors.push(msg);

        if (attempt < target.retries) {
          const waitMs = attempt * 4000;
          console.log(`等待 ${waitMs / 1000} 秒后重试...`);
          await sleep(waitMs);
        }
      }
    }
    console.warn(`[切换] ${target.model} 已重试 ${target.retries} 次均失败，切换下一个备用模型...`);
  }

  throw new Error(`所有模型均生成失败：\n${errors.join('\n')}`);
}

// ================= 内容清洗与 Frontmatter 校验 =================
function extractTomlField(frontmatter, key) {
  const regex = new RegExp(`^${key}\\s*=\\s*(['"])(.*?)\\1\\s*$`, 'm');
  const match = frontmatter.match(regex);
  return match ? match[2].trim() : '';
}

function escapeTomlDoubleQuoted(str) {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function sanitizeAndParseMarkdown(rawText, beijingDate, rawTitle, presetSlug) {
  // 1. 去除外层可能出现的 markdown 代码块包裹
  let cleaned = rawText
    .replace(/^```(?:markdown|md|toml)?\s*\n?/i, '')
    .replace(/\n?```\s*$/i, '')
    .trim();

  // 2. 定位 TOML Frontmatter (+++ ... +++)
  const firstFence = cleaned.indexOf('+++');
  if (firstFence === -1) {
    throw new Error('未找到开头的 +++ Frontmatter');
  }
  cleaned = cleaned.slice(firstFence);

  const match = cleaned.match(/^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+\r?\n([\s\S]*)$/);
  if (!match) {
    throw new Error('Frontmatter +++ 格式不完整');
  }

  let frontmatter = match[1].trim();
  let body = match[2].trim();

  // 3. 清理正文：移除残留的 [1] 引用标记与正文开头可能误加的 H1 大标题
  body = body
    .replace(/(?<!\!)\[\d+(?:\s*,\s*\d+)*\](?!\()/g, '')
    .replace(/^#\s+[^\n]+\r?\n+/, '')
    .trim();

  // 4. 解析并修复 title（若单引号内含撇号则自动转为双引号，防止 Hugo 构建报错）
  let finalTitle = extractTomlField(frontmatter, 'title') || rawTitle;
  const titleLineRegex = /^title\s*=\s*.+$/m;
  if (titleLineRegex.test(frontmatter)) {
    frontmatter = frontmatter.replace(
      titleLineRegex,
      `title = "${escapeTomlDoubleQuoted(finalTitle)}"`
    );
  } else {
    frontmatter += `\ntitle = "${escapeTomlDoubleQuoted(finalTitle)}"`;
  }

  // 5. 强制写入准确的北京时间 date
  const dateLineRegex = /^date\s*=\s*.+$/m;
  if (dateLineRegex.test(frontmatter)) {
    frontmatter = frontmatter.replace(dateLineRegex, `date = '${beijingDate}'`);
  } else {
    frontmatter = `date = '${beijingDate}'\n` + frontmatter;
  }

  // 6. 确定并统一 slug
  const aiSlug = extractTomlField(frontmatter, 'slug');
  const finalSlug = slugify(presetSlug || aiSlug || finalTitle || rawTitle);
  if (!finalSlug) {
    throw new Error('无法生成有效的 slug');
  }

  const slugLineRegex = /^slug\s*=\s*.+$/m;
  if (slugLineRegex.test(frontmatter)) {
    frontmatter = frontmatter.replace(slugLineRegex, `slug = '${finalSlug}'`);
  } else {
    frontmatter = frontmatter.replace(
      titleLineRegex,
      `title = "${escapeTomlDoubleQuoted(finalTitle)}"\nslug = '${finalSlug}'`
    );
  }

  const finalMarkdown = `+++\n${frontmatter}\n+++\n\n${body}\n`;
  return { finalMarkdown, finalSlug, finalTitle };
}

// ================= 主流程 =================
async function main() {
  if (!fs.existsSync(TITLES_FILE)) {
    throw new Error(`未找到 ${TITLES_FILE}`);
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

  console.log(`[开始] 准备生成文章: "${rawTitle}"`);
  const prompt = buildPrompt(rawTitle, beijingDate, presetSlug);

  const { text, model } = await generateWithFallback(prompt);
  const { finalMarkdown, finalSlug, finalTitle } = sanitizeAndParseMarkdown(
    text,
    beijingDate,
    rawTitle,
    presetSlug
  );

  // 确保 /content/post 目录存在并避免文件名冲突
  fs.mkdirSync(POSTS_DIR, { recursive: true });
  let uniqueSlug = finalSlug;
  let outputPath = path.join(POSTS_DIR, `${uniqueSlug}.md`);
  let counter = 2;
  while (fs.existsSync(outputPath)) {
    uniqueSlug = `${finalSlug}-${counter}`;
    outputPath = path.join(POSTS_DIR, `${uniqueSlug}.md`);
    counter++;
  }

  const finalOutputContent =
    uniqueSlug === finalSlug
      ? finalMarkdown
      : finalMarkdown.replace(`slug = '${finalSlug}'`, `slug = '${uniqueSlug}'`);

  fs.writeFileSync(outputPath, finalOutputContent, 'utf8');
  console.log(`[保存] 已写入博文: content/post/${uniqueSlug}.md`);

  // 回写 titles.json：记录实际成功的模型、slug、URL、发布时间
  const fullUrl = `${SITE_DOMAIN}${POST_URL_PREFIX}${uniqueSlug}/`;
  titles[targetIndex] = {
    ...item,
    title: finalTitle,
    slug: uniqueSlug,
    published: true,
    model,
    publishedAt: beijingDate,
    url: fullUrl,
  };

  fs.writeFileSync(TITLES_FILE, JSON.stringify(titles, null, 2) + '\n', 'utf8');
  console.log(`[完成] 已更新 titles.json | 模型: ${model} | 链接: ${fullUrl}`);
}

main().catch((err) => {
  console.error('[致命错误]', err);
  process.exit(1);
});