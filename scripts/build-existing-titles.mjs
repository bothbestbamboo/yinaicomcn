import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const POSTS_DIR = path.join(ROOT_DIR, 'content', 'post');
// 特别注意：yinai.com.cn 的 titles.json 在根目录
const TITLES_JSON_PATH = path.join(ROOT_DIR, 'titles.json');
const OUTPUT_PATH = path.join(ROOT_DIR, 'scripts', 'existing-titles.json');
const LOW_WATERMARK = 15;

function stripBom(str) {
  return String(str || '').replace(/^\uFEFF/, '');
}

function unquoteValue(raw) {
  const s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
    }
  }
  if (s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).trim();
  }
  return s;
}

// 同时支持 Hugo TOML (+++) 和 YAML (---) 两种 frontmatter
function extractTitleFromMarkdown(content) {
  const clean = stripBom(content);
  const fmMatch = clean.match(/^(\+\+\+|---)\r?\n([\s\S]*?)\r?\n\1(?:\r?\n|$)/);
  if (fmMatch) {
    const fm = fmMatch[2];
    const tomlLine = fm.match(/^title\s*=\s*(.+)$/m);
    if (tomlLine) return unquoteValue(tomlLine[1]);
    const yamlLine = fm.match(/^title:\s*(.+)$/m);
    if (yamlLine) return unquoteValue(yamlLine[1]);
  }
  const h1Match = clean.match(/^#\s+(.+)$/m);
  return h1Match ? h1Match[1].trim() : '';
}

function isTaskPending(item) {
  if (!item) return false;
  if (item.published === true) return false;
  if (item.published === false) return true;
  return !item.title || !item.title.trim() || !item.slug || !item.slug.trim();
}

function main() {
  if (!fs.existsSync(POSTS_DIR)) {
    throw new Error(`找不到文章目录: ${POSTS_DIR}`);
  }
  if (!fs.existsSync(TITLES_JSON_PATH)) {
    throw new Error(`未找到根目录 titles.json: ${TITLES_JSON_PATH}`);
  }

  const files = fs.readdirSync(POSTS_DIR).filter((f) => /\.(md|mdx)$/i.test(f) && !/^_?index\.(md|mdx)$/i.test(f));
  const byKey = new Map();
  const failed = [];

  for (const file of files) {
    const slug = file.replace(/\.(md|mdx)$/i, '');
    const content = fs.readFileSync(path.join(POSTS_DIR, file), 'utf8');
    const title = extractTitleFromMarkdown(content);
    if (title) {
      byKey.set(slug, {
        slug,
        finalTitle: title,
        plannedTitle: '',
        published: true,
      });
    } else {
      failed.push(file);
    }
  }

  let unpublishedCount = 0;
  const list = JSON.parse(stripBom(fs.readFileSync(TITLES_JSON_PATH, 'utf8')));
  list.forEach((row, idx) => {
    const pending = isTaskPending(row);
    if (pending) unpublishedCount++;

    const rowSlug = String(row.slug || '').trim();
    const rowTitle = String(row.title || row.topic || row.topicHint || '').trim();
    const existing = rowSlug ? byKey.get(rowSlug) : null;

    if (existing) {
      if (rowTitle && rowTitle !== existing.finalTitle) {
        existing.plannedTitle = rowTitle;
      }
      existing.published = !pending;
    } else {
      const key = rowSlug || `pending-${idx + 1}`;
      byKey.set(key, {
        slug: rowSlug,
        finalTitle: rowTitle,
        plannedTitle: '',
        published: !pending,
      });
    }
  });

  const allEntries = Array.from(byKey.values());
  const uniqueTitleSet = new Set();
  for (const e of allEntries) {
    if (e.finalTitle) uniqueTitleSet.add(e.finalTitle);
    if (e.plannedTitle) uniqueTitleSet.add(e.plannedTitle);
  }

  const output = {
    updatedAt: new Date().toISOString(),
    stats: {
      mdFiles: files.length,
      mdExtracted: files.length - failed.length,
      mdFailed: failed.length,
      totalRecords: allEntries.length,
      uniqueTitlesForDedup: uniqueTitleSet.size,
      unpublishedInQueue: unpublishedCount,
      lowWatermark: LOW_WATERMARK,
      needReplenish: unpublishedCount < LOW_WATERMARK,
    },
    entries: allEntries,
    dedupTitles: Array.from(uniqueTitleSet),
  };

  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  console.log('=== 扫描完成 (yinai.com.cn) ===');
  console.log(`MD/MDX 文件总数: ${output.stats.mdFiles} | 成功提取标题: ${output.stats.mdExtracted} | 失败: ${output.stats.mdFailed}`);
  if (failed.length > 0) console.log('提取失败文件（前10个）:', failed.slice(0, 10));
  console.log(`合并后总记录(含待发): ${output.stats.totalRecords} | 去重标题池: ${output.stats.uniqueTitlesForDedup}`);
  console.log(`当前待发布条数: ${unpublishedCount}（阈值 < ${LOW_WATERMARK}，是否需要补货: ${output.stats.needReplenish ? '是' : '否'}）`);
  console.log(`已输出至: ${OUTPUT_PATH}`);
}

main();
