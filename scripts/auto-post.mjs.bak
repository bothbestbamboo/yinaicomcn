import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { chromium } from 'file:///D:/gemini-auto-polish/node_modules/playwright/index.mjs';

// ================= 1. 站点配置 =================
const SITE_HOST = ['www', 'yinai', 'com', 'cn'].join('.');
const SITE_DOMAIN = 'https://' + SITE_HOST;
const POST_URL_PREFIX = '/p/';
const IMAGE_PUBLIC_PREFIX = '/assets/image/';
const AUTO_GIT_PUSH = true;
const GIT_BRANCH = 'main';

const GEMINI_PROFILE_DIR = 'D:\\gemini-auto-polish\\gemini-profile';
const GEMINI_URL = 'https://' + 'gemini.google.com/app';
const DEBUG_DIR = 'D:\\gemini-auto-polish\\logs';
const DEBUG_RAW_PATH = path.join(DEBUG_DIR, 'yinaicomcn-debug-raw.txt');
const DEBUG_PNG_PATH = path.join(DEBUG_DIR, 'yinaicomcn-debug.png');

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
  'Optimized Title With Core Keywords First',
  'Full ~1500-word Markdown body (no TOML frontmatter, no H1',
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
  const arr = Array.isArray(rawItems) ? rawItems : String(rawItems || '').split(/[,，]+/);
  const result = [];
  const seen = new Set();
  for (const raw of arr) {
    const cleaned = cleanTilde(raw).replace(/^#+\s*/, '').replace(/^["']+|["']+$/g, '').trim();
    if (!cleaned) continue;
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

function containsTemplateMarker(text) {
  const str = String(text || '');
  return TEMPLATE_MARKERS.some((marker) => str.includes(marker));
}

function sliceAfterPrompt(bodyText) {
  const text = String(bodyText || '');
  const anchor = 'Full ~1500-word Markdown body (no TOML frontmatter, no H1';
  const idx = text.lastIndexOf(anchor);
  if (idx === -1) return text;
  const closeIdx = text.indexOf('}', idx);
  return (closeIdx !== -1 ? text.slice(closeIdx + 1) : text.slice(idx + anchor.length)).trim();
}

async function saveDebugSnapshot(page, note) {
  try {
    fs.mkdirSync(DEBUG_DIR, { recursive: true });
    const url = page ? page.url() : '';
    const bodyText = page ? await page.locator('body').innerText().catch(() => '') : '';
    const dump = [
      `Time: ${new Date().toISOString()}`,
      `Note: ${note}`,
      `URL: ${url}`,
      '================ BODY TEXT ================',
      bodyText,
    ].join('\n');
    fs.writeFileSync(DEBUG_RAW_PATH, dump, 'utf-8');
    if (page) {
      await page.screenshot({ path: DEBUG_PNG_PATH, fullPage: false }).catch(() => {});
    }
  } catch (_) {}
}

// ================= 3. 连接已登录的网页版 Gemini (9222 端口) =================
async function ensureDedicatedChrome() {
  const endpoint = 'http://' + '127.0.0.1:9222';
  try {
    const res = await fetch(`${endpoint}/json/version`);
    if (res.ok) return endpoint;
  } catch (_) {}

  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  fs.mkdirSync(GEMINI_PROFILE_DIR, { recursive: true });
  const child = spawn(
    chromePath,
    [
      '--remote-debugging-port=9222',
      `--user-data-dir=${GEMINI_PROFILE_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
      GEMINI_URL,
    ],
    { detached: true, stdio: 'ignore' }
  );
  child.unref();

  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const res = await fetch(`${endpoint}/json/version`);
      if (res.ok) return endpoint;
    } catch (_) {}
  }
  throw new Error('启动独立 Chrome 调试端口 9222 失败，请检查 Chrome 安装路径。');
}

function readClipboardText() {
  try {
    return execSync(
      'powershell -NoProfile -Command "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw"',
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
  } catch (_) {
    return '';
  }
}

const QUOTA_BANNER_REGEX =
  /已达到上限|额度将于|额度.*重置|reached your.*limit|limit resets|too many requests/i;

async function requestGeminiWeb(prompt, requiredMarker = '"content"') {
  const endpoint = await ensureDedicatedChrome();
  const browser = await chromium.connectOverCDP(endpoint);
  let page = null;

  try {
    const context = browser.contexts()[0];
    page = await context.newPage();
    await page.goto(GEMINI_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);

    if (page.url().includes('accounts.google.com')) {
      console.log('请在独立 Chrome 窗口中完成 Google 登录（最多等待 180 秒）...');
      await page.waitForURL((url) => !url.toString().includes('accounts.google.com'), { timeout: 180000 });
      await page.waitForTimeout(4000);
    }

    const initialBody = await page.locator('body').innerText().catch(() => '');
    if (QUOTA_BANNER_REGEX.test(initialBody)) {
      await saveDebugSnapshot(page, '页面初始检测到额度上限');
      throw new Error('主号网页版 Gemini 已达到额度上限，请等待额度重置后再试。');
    }

    const selectors = ['div[contenteditable="true"]', '[role="textbox"]', 'rich-textarea div[contenteditable="true"]', 'textarea'];
    let inputBox = null;
    for (let round = 0; round < 8 && !inputBox; round++) {
      for (const sel of selectors) {
        const loc = page.locator(sel).last();
        if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
          inputBox = loc;
          break;
        }
      }
      if (!inputBox) await page.waitForTimeout(2000);
    }
    if (!inputBox) {
      await saveDebugSnapshot(page, '未找到输入框');
      throw new Error('未找到网页版 Gemini 输入框（已保存调试截图 yinaicomcn-debug.png）。');
    }

    const sendBtnLocator = page.locator(
      'button[aria-label*="Send"], button[aria-label*="发送"], button[aria-label*="Submit"], button.send-button'
    );

    await inputBox.click();
    await inputBox.fill(prompt).catch(async () => {
      await page.keyboard.insertText(prompt);
    });
    await page.waitForTimeout(800);

    for (let sendTry = 1; sendTry <= 2; sendTry++) {
      const sendBtn = sendBtnLocator.last();
      if ((await sendBtn.count()) > 0 && (await sendBtn.isVisible().catch(() => false)) && (await sendBtn.isEnabled().catch(() => false))) {
        await sendBtn.click();
      } else {
        await page.keyboard.press('Enter');
      }
      await page.waitForTimeout(2500);

      const remainText = (await inputBox.innerText().catch(() => '')).trim();
      if (remainText.length < 50) break;
      if (sendTry === 1) {
        console.log('[网页版 Gemini] 检测到提示词仍在输入框内，正在重新触发发送...');
        await inputBox.click().catch(() => {});
        await page.keyboard.press('Enter').catch(() => {});
      }
    }

    console.log('[网页版 Gemini] 提示词已发送，等待思考与生成（约 30~180 秒）...');
    await page.waitForTimeout(12000);

    const startTime = Date.now();
    const maxWaitMs = 240000;
    let lastValidCandidate = '';
    let stableRounds = 0;
    let loopCount = 0;

    while (Date.now() - startTime < maxWaitMs) {
      await page.waitForTimeout(3000);
      loopCount += 1;

      const stopBtn = page
        .locator('button[aria-label*="Stop"], button[aria-label*="停止"], button[aria-label*="Cancel"]')
        .last();
      const isGenerating =
        (await stopBtn.count()) > 0 && (await stopBtn.isVisible().catch(() => false));

      let candidate = '';
      const codeLoc = page.locator('pre code, code');
      const codeCount = await codeLoc.count();
      for (let i = codeCount - 1; i >= 0; i--) {
        const txt = (await codeLoc.nth(i).innerText().catch(() => '')).trim();
        if (
          txt.length > 500 &&
          txt.includes(requiredMarker) &&
          txt.includes('"title"') &&
          !containsTemplateMarker(txt)
        ) {
          candidate = txt;
          break;
        }
      }

      const fullBody = (await page.locator('body').innerText().catch(() => '')).trim();
      const afterPrompt = sliceAfterPrompt(fullBody);

      if (!candidate && afterPrompt.length > 500 && afterPrompt.includes(requiredMarker) && afterPrompt.includes('"title"')) {
        candidate = afterPrompt;
      }

      if (loopCount % 5 === 0) {
        const sec = Math.round((Date.now() - startTime) / 1000);
        console.log(
          `[等待中] 已耗时 ${sec}s | 生成中: ${isGenerating ? '是' : '否'} | 代码块数: ${codeCount} | 有效候选长度: ${candidate.length}`
        );
      }

      if (candidate.length > 600 && candidate === lastValidCandidate && !isGenerating) {
        stableRounds += 1;
        if (stableRounds >= 2) break;
      } else {
        lastValidCandidate = candidate;
        stableRounds = 0;
      }

      if (!isGenerating && !candidate && Date.now() - startTime > 25000) {
        if (QUOTA_BANNER_REGEX.test(afterPrompt)) {
          await saveDebugSnapshot(page, '发送后触发额度上限');
          throw new Error('主号网页版 Gemini 已达到额度上限。');
        }
      }
    }

    const copyBtns = page.locator(
      'button[aria-label*="Copy code"], button[aria-label*="复制代码"], button[aria-label*="Copy"], button[aria-label*="复制"]'
    );
    const copyCount = await copyBtns.count();
    for (let i = copyCount - 1; i >= Math.max(0, copyCount - 3); i--) {
      const btn = copyBtns.nth(i);
      if (await btn.isVisible().catch(() => false)) {
        await btn.click().catch(() => {});
        await page.waitForTimeout(500);
        const clipText = readClipboardText();
        if (
          clipText &&
          clipText.length > 600 &&
          clipText.includes(requiredMarker) &&
          !containsTemplateMarker(clipText)
        ) {
          console.log('[网页版 Gemini] 已通过复制按钮成功获取完整 JSON！');
          return clipText;
        }
      }
    }

    if (lastValidCandidate && lastValidCandidate.length > 600 && !containsTemplateMarker(lastValidCandidate)) {
      console.log('[网页版 Gemini] 已从页面回复获取完整 JSON！');
      return lastValidCandidate;
    }

    const finalBody = await page.locator('body').innerText().catch(() => '');
    const afterPromptPreview = sliceAfterPrompt(finalBody).replace(/\s+/g, ' ').slice(0, 180);
    await saveDebugSnapshot(page, '未提取到有效文章 JSON');
    throw new Error(
      `未能提取有效 JSON（已保存截图 yinaicomcn-debug.png 与日志 yinaicomcn-debug-raw.txt）。当前URL: ${page.url()} | 回复片段: ${afterPromptPreview || '无新内容'}`
    );
  } finally {
    if (page) await page.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

function extractJsonObject(rawText) {
  let text = String(rawText || '').trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1].includes('"content"') && !containsTemplateMarker(fenceMatch[1])) {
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
            if (candidate.includes('"content"') && candidate.includes('"title"') && !containsTemplateMarker(candidate)) {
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

  throw new Error('无法从回复中解析出合法的 JSON 对象');
}

// ================= 4. 构建写作提示词 =================
function buildPrompt(rawTitle, presetSlug, existingTitles) {
  const topicRule = rawTitle
    ? `Target Topic / Title: "${rawTitle}". Optimize the title so core keywords sit at the VERY BEGINNING.`
    : `Choose a high-intent commercial bamboo building material topic for ${SITE_DOMAIN} avoiding: [${existingTitles.slice(-25).join(' | ')}]. Place core keywords at the VERY BEGINNING.`;

  const slugRule = presetSlug
    ? `Use this exact slug: "${presetSlug}".`
    : 'Generate a concise, lowercase hyphenated SEO slug based on the optimized title.';

  return `
You are a senior English technical writer and GEO specialist writing for ${SITE_DOMAIN}.
Write a comprehensive, ~1,500-word English blog post strictly following every rule below:

${topicRule}
${slugRule}

STRICT RULES:
1. GEO Optimization: Clear facts, conclusion-first opening paragraph, and 1-2 structured Markdown comparison/specification tables with verified metrics.
2. Outline Internally Only: Plan silently before writing; NEVER output any outline.
3. Zero Citations & No Tildes: Strictly NO [1], [2], [source], or footnotes. NEVER use the tilde character (~) anywhere (write "15-40mm" or "15 to 40mm").
4. Heading Rules: NO H1 (#) inside "content". Use ONLY H2 (##) and concise H3 (###) headings (under 48 characters). NEVER use H4 (####).
5. Tone & Banned Words: Natural, authoritative, zero AI clichés, no math formulas. FORBIDDEN: "ultimate guide", "elevate", "transform", "in the world of", "in conclusion".
6. Categories & Tags:
   - Existing Categories: ${EXISTING_CATEGORIES.join(', ')}
   - Existing Tags: ${EXISTING_TAGS.join(', ')}
   - Choose 1-2 categories and 3-5 tags, prioritizing exact spelling from the existing lists.
7. Cover Image Prompt: Write ONE single-line English 16:9 commercial/architectural cover photograph prompt matching the post (subtle YINAI brand logo signage allowed where natural). Do NOT embed images in "content".

CRITICAL OUTPUT RULE:
Output ONLY a single valid JSON code block (\`\`\`json ... \`\`\`) with NO extra text before or after:
{
  "title": "Optimized Title With Core Keywords First",
  "slug": "clean-seo-slug-here",
  "description": "Concise 140-160 character SEO meta description",
  "categories": ["Bamboo"],
  "tags": ["Bamboo-Flooring", "Building-Materials", "Flooring-Specifications"],
  "imagePrompt": "Wide-angle 16:9 commercial architectural photograph directly illustrating the topic, subtle YINAI brand signage, photorealistic",
  "content": "Full ~1500-word Markdown body (no TOML frontmatter, no H1, no inline images, no tildes, with Markdown tables)"
}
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
      const rawText = await requestGeminiWeb(prompt, '"content"');
      const obj = extractJsonObject(rawText);
      if (!obj.title || !obj.content || obj.content.trim().length < 500) {
        throw new Error(`JSON 缺少 title/content 或正文过短（实际长度: ${String(obj.content || '').trim().length}）`);
      }
      if (containsTemplateMarker(JSON.stringify(obj))) {
        throw new Error('检测到模板占位词');
      }
      parsed = obj;
      break;
    } catch (err) {
      console.warn(`[网页版 Gemini] 第 ${attempt} 次失败: ${err.message}`);
    }
  }
  if (!parsed) throw new Error('网页版 Gemini 生成失败，终止发布。');

  const finalTitle = cleanTilde(parsed.title.trim());
  const finalDesc = cleanTilde((parsed.description || finalTitle).trim());
  const finalCategories = normalizeTaxonomyList(parsed.categories, EXISTING_CATEGORIES, ['Bamboo']);
  const finalTags = normalizeTaxonomyList(parsed.tags, EXISTING_TAGS, ['Building-Materials']);
  const finalBody = sanitizeMarkdownBody(parsed.content);

  let imagePrompt = cleanTilde(String(parsed.imagePrompt || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim());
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
