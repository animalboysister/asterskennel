/* Shared by the survey page and the results page:
   reading questions.txt, small HTML helpers, and talking to Supabase. */

const QUESTION_TYPES = ['text', 'paragraph', 'radio', 'checkbox', 'scale', 'country'];

/* ---------- questions.txt ---------- */

async function loadSurvey() {
  const res = await fetch('questions.txt', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Couldn't load questions.txt (error ${res.status}).`);
  return parseQuestions(await res.text());
}

function parseQuestions(source) {
  const survey = { title: '', intro: [], sections: [], questions: [], errors: [] };
  let section = null;   // the section new questions go into
  let question = null;  // the question new options and hints go into
  let lastText = null;  // the list of paragraphs the previous line was added to
  const names = new Set();
  const fail = (n, msg) => survey.errors.push(`Line ${n}: ${msg}`);

  source.split(/\r?\n/).forEach((raw, i) => {
    const n = i + 1;
    const line = raw.trim();
    let m;

    if (!line) { lastText = null; return; }
    if (line.startsWith('//')) return;

    // ## Section
    if ((m = line.match(/^##\s+(.+)/))) {
      section = { title: m[1], intro: [], questions: [] };
      survey.sections.push(section);
      question = lastText = null;
      return;
    }

    // # Title
    if ((m = line.match(/^#\s+(.+)/))) {
      survey.title = m[1];
      question = lastText = null;
      return;
    }

    // [type name] Question text *
    if ((m = line.match(/^\[\s*([a-z]+)(?:\s+([\w-]+))?\s*\](?!\()\s*(.*)$/i))) {
      lastText = null;
      const type = m[1].toLowerCase();
      let text = m[3].trim();
      const required = text.endsWith('*');
      if (required) text = text.slice(0, -1).trim();

      if (!QUESTION_TYPES.includes(type)) {
        fail(n, `"[${m[1]}]" isn't a question type. Use [text], [paragraph], [radio], [checkbox], [scale] or [country].`);
        question = { type: 'radio', options: [], hint: [], ignored: true };
        return;
      }
      if (!text) {
        fail(n, 'This question has no wording.');
        question = { type, options: [], hint: [], ignored: true };
        return;
      }

      const id = m[2] || slugify(text);
      if (names.has(id)) fail(n, `Two questions are both called "${id}". Give this one its own name, like [${type} ${id}_2].`);
      names.add(id);

      if (!section) {
        section = { title: '', intro: [], questions: [] };
        survey.sections.push(section);
      }
      question = { id, type, text, required, hint: [], options: [], showIf: [], line: n };
      // A scale always starts with the numbers 1 to 5. Any options listed under it come after.
      if (type === 'scale') question.options = ['1', '2', '3', '4', '5'].map(label => ({ label }));
      section.questions.push(question);
      survey.questions.push(question);
      return;
    }

    // - Option   /   - Other: ___
    if ((m = line.match(/^-\s+(.+)/))) {
      lastText = null;
      if (!question) return fail(n, "This option isn't under a question.");
      if (question.ignored) return;
      if (!['radio', 'checkbox', 'scale'].includes(question.type)) {
        return fail(n, `Options only go under [radio], [checkbox] or [scale] questions, not [${question.type}].`);
      }
      let label = m[1].trim();
      const writeIn = /_{3,}$/.test(label);
      if (writeIn) label = label.replace(/[\s:]*_{3,}$/, '').trim() || 'Other';
      if (question.options.some(o => o.label === label)) return fail(n, `"${label}" is listed twice.`);

      const option = { label, writeIn };
      if (writeIn) {
        const before = question.options.filter(o => o.writeIn).length;
        option.key = `${question.id}__other${before ? before + 1 : ''}`;
      }
      question.options.push(option);
      return;
    }

    // 1 = Not at all   /   5 = Very much   (what the ends of a scale mean)
    if (question?.type === 'scale' && !question.ignored && (m = line.match(/^(\d+)\s*=\s*(.+)/))) {
      lastText = null;
      if (m[1] !== '1' && m[1] !== '5') return fail(n, 'Only 1 and 5, the two ends of the scale, can have a description.');
      question.options[m[1] - 1].meaning = m[2];
      return;
    }

    // (only if name = Option | Another option)
    if (/^\(\s*only if\b/i.test(line)) {
      lastText = null;
      if (!question) return fail(n, 'An "(only if …)" line goes under the question it belongs to.');
      if (question.ignored) return;
      const condition = parseCondition(line, survey.questions.filter(q => q !== question));
      if (condition.error) return fail(n, condition.error);
      question.showIf.push(condition);
      return;
    }

    // Anything else is text: an intro under the title or a section, or a hint under a question.
    const target = question ? question.hint : section ? section.intro : survey.intro;
    if (lastText === target) target[target.length - 1] += ' ' + line;
    else target.push(line);
    lastText = target;
  });

  for (const q of survey.questions) {
    if ((q.type === 'radio' || q.type === 'checkbox') && !q.options.length) {
      fail(q.line, `"${q.text}" needs some options (lines starting with "- ").`);
    }
  }
  return survey;
}

function parseCondition(line, earlier) {
  const m = line.match(/^\(\s*only if\s+([\w-]+)\s*=\s*(.+?)\s*\)$/i);
  if (!m) return { error: 'This should look like "(only if name = Answer)", where name is the one-word name of an earlier question.' };

  const source = earlier.find(q => q.id === m[1]);
  if (!source) return { error: `There's no question called "${m[1]}" above this one.` };
  if (!source.options.length) return { error: `"${m[1]}" has no options to choose from, so it can't be used in "(only if …)".` };

  // Forgive differences in capitals, curly quotes, and a copied write-in blank.
  const plain = s => s.trim().toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[\s:]*_{3,}$/, '');
  const options = [];
  for (const wanted of m[2].split('|')) {
    const option = source.options.find(o => plain(o.label) === plain(wanted));
    if (!option) return { error: `"${wanted.trim()}" isn't one of the options for "${m[1]}".` };
    options.push(option.label);
  }
  return { id: source.id, question: source.text, options };
}

function slugify(text) {
  return text.toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 40)
    .replace(/^_+|_+$/g, '') || 'question';
}

// Whether someone with these answers gets asked this question.
function isShown(q, answers) {
  return q.showIf.every(c => [].concat(answers[c.id] ?? []).some(v => c.options.includes(v)));
}

function hasAnswer(answers, q) {
  const v = answers[q.id];
  return Array.isArray(v) ? v.length > 0 : v != null && v !== '';
}

/* ---------- HTML helpers ---------- */

const $ = id => document.getElementById(id);

function esc(value) {
  return String(value).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// Plain text with **bold** and [links](https://…)
function inline(text) {
  return esc(text)
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function paragraphs(list, className = '') {
  const cls = className ? ` class="${className}"` : '';
  return list.map(p => `<p${cls}>${inline(p)}</p>`).join('');
}

function notice(kind, html) {
  const div = document.createElement('div');
  div.className = `notice ${kind}`;
  div.innerHTML = html;
  $('notices').append(div);
  return div;
}

/* ---------- Supabase ---------- */
/* Plain fetch calls to Supabase's REST API, so no extra libraries are needed. */

const db = {
  configured() {
    return Boolean(CENSUS_CONFIG.supabaseUrl && CENSUS_CONFIG.supabaseKey);
  },

  url(path) {
    return CENSUS_CONFIG.supabaseUrl.trim().replace(/\/+$/, '') + path;
  },

  headers(token) {
    const key = CENSUS_CONFIG.supabaseKey.trim();
    const headers = { apikey: key, 'Content-Type': 'application/json' };
    // Older "anon" keys are JWTs and also go in Authorization; newer publishable keys don't.
    const bearer = token || (key.startsWith('eyJ') ? key : null);
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    return headers;
  },

  async insert(answers) {
    const res = await fetch(db.url('/rest/v1/responses'), {
      method: 'POST',
      headers: { ...db.headers(), Prefer: 'return=minimal' },
      body: JSON.stringify({ answers }),
    });
    if (!res.ok) throw await db.error(res);
  },

  async signIn(email, password) {
    const res = await fetch(db.url('/auth/v1/token?grant_type=password'), {
      method: 'POST',
      headers: db.headers(),
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) throw await db.error(res);
    return (await res.json()).access_token;
  },

  async fetchAll(token) {
    const rows = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
      const res = await fetch(
        db.url(`/rest/v1/responses?select=created_at,answers&order=created_at.asc&offset=${from}&limit=${pageSize}`),
        { headers: db.headers(token) },
      );
      if (!res.ok) throw await db.error(res);
      const page = await res.json();
      rows.push(...page);
      if (page.length < pageSize) return rows;
    }
  },

  async error(res) {
    let message = res.statusText || `error ${res.status}`;
    try {
      const body = await res.json();
      message = body.msg || body.error_description || body.message || message;
    } catch { /* not JSON */ }
    const err = new Error(message);
    err.status = res.status;
    return err;
  },
};
