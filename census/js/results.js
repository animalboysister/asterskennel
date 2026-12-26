/* The results page: sign in, load every response, and summarise each question. */

const TOKEN_KEY = 'census-admin-token';
let survey;
let rows = [];

start();

async function start() {
  try {
    survey = await loadSurvey();
  } catch (err) {
    notice('error', esc(err.message));
    return;
  }
  if (survey.title) {
    $('title').textContent = survey.title;
    document.title = `${survey.title} — results`;
  }
  if (!db.configured()) {
    notice('warn', '<strong>Not connected to Supabase yet.</strong> Fill in config.js first.');
    return;
  }
  const token = sessionStorage.getItem(TOKEN_KEY);
  if (token) load(token);
  else showLogin();
}

function showLogin(message = '') {
  $('dashboard').hidden = true;
  $('login').hidden = false;
  $('login-error').textContent = message;
}

async function load(token) {
  try {
    showDashboard(await db.fetchAll(token));
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      sessionStorage.removeItem(TOKEN_KEY);
      showLogin('Please sign in again.');
    } else {
      notice('error', `Couldn’t load responses: ${esc(err.message)}`);
    }
  }
}

function showDashboard(data) {
  rows = data;
  $('login').hidden = true;
  $('dashboard').hidden = false;
  buildFilter();
  render();
}

/* ---------- filter ---------- */

// The answers a question can be counted by. For countries, that's the ones
// people gave, most common first.
function choices(q, list) {
  if (q.type !== 'country') return q.options.map(o => o.label);
  const counts = new Map();
  for (const r of list) {
    const place = r.answers[q.id];
    if (place) counts.set(place, (counts.get(place) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([place]) => place);
}

// How an answer is written on this page. The ends of a scale say what they mean.
function answerText(q, label) {
  const meaning = q.options.find(o => o.label === label)?.meaning;
  return meaning ? `${label} – ${meaning}` : label;
}

function buildFilter() {
  const current = $('filter').value;
  const groups = survey.questions
    .map(q => ({ q, labels: choices(q, rows) }))
    .filter(({ labels }) => labels.length)
    .map(({ q, labels }) => `
      <optgroup label="${esc(q.text)}">
        ${labels.map(label => `<option value="${esc(JSON.stringify([q.id, label]))}">${esc(answerText(q, label))}</option>`).join('')}
      </optgroup>`);
  $('filter').innerHTML = `<option value="">Everyone</option>${groups.join('')}`;
  $('filter').value = current;
  if ($('filter').selectedIndex < 0) $('filter').value = '';
}

function filteredRows() {
  const value = $('filter').value;
  if (!value) return rows;
  const [id, label] = JSON.parse(value);
  return rows.filter(r => [].concat(r.answers[id] ?? []).includes(label));
}

/* ---------- drawing ---------- */

function render() {
  const shown = filteredRows();
  const latest = rows.length
    ? new Date(rows[rows.length - 1].created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
    : null;

  $('summary').innerHTML = $('filter').value
    ? `<strong>${shown.length}</strong> of ${rows.length} responses`
    : `<strong>${rows.length}</strong> ${rows.length === 1 ? 'response' : 'responses'}${latest ? ` · latest ${latest}` : ''}`;

  if (!rows.length) {
    $('results').innerHTML = `<p class="empty">No responses yet. If you were expecting some, check that your
      email address is in the “Admins can read responses” rule in setup.sql.</p>`;
    return;
  }

  $('results').innerHTML = survey.sections.map(s => `
    <section class="section">
      ${s.title ? `<h2>${inline(s.title)}</h2>` : ''}
      ${s.questions.map(q => renderResult(q, shown)).join('')}
    </section>`).join('');
}

function renderResult(q, list) {
  const answered = list.filter(r => hasAnswer(r.answers, q)).length;
  // Follow-up questions are measured against the people who were asked them.
  const asked = list.filter(r => isShown(q, r.answers) || hasAnswer(r.answers, q)).length;
  const conditions = q.showIf.map(c => `${c.options.map(o => `“${esc(o)}”`).join(' or ')} to “${esc(c.question)}”`);
  const note = (q.type === 'checkbox' ? ' · people could choose more than one' : '')
    + (q.type === 'scale' ? average(q, list) : '')
    + (conditions.length ? `<br>Only asked after ${conditions.join(', and ')}` : '');
  const head = `
    <h3>${inline(q.text)}</h3>
    <p class="meta">${answered} of ${asked} answered${note}</p>`;

  if (q.type === 'text' || q.type === 'paragraph') {
    const answers = list.map(r => r.answers[q.id]).filter(Boolean);
    return `<div class="result">${head}${answerList(answers, `Read ${answers.length} answers`, answers.length <= 5)}</div>`;
  }

  // Count each option, in the order they're listed. Answers that no longer
  // match an option (because it was renamed or removed) are added at the end.
  const counts = new Map(choices(q, list).map(label => [label, 0]));
  const listed = new Set(counts.keys());
  for (const r of list) {
    for (const value of [].concat(r.answers[q.id] ?? [])) counts.set(value, (counts.get(value) || 0) + 1);
  }

  const bars = [...counts].map(([label, count]) => {
    const pct = answered ? (count / answered) * 100 : 0;
    return `
      <div class="bar-row${listed.has(label) ? '' : ' unlisted'}">
        <span class="bar-label">${esc(answerText(q, label))}</span>
        <span class="bar"><span style="width:${pct.toFixed(1)}%"></span></span>
        <span class="bar-num">${count} <span class="pct">${Math.round(pct)}%</span></span>
      </div>`;
  }).join('');

  const writeIns = q.options.filter(o => o.writeIn).map(o => {
    const answers = list.map(r => r.answers[o.key]).filter(Boolean);
    return answerList(answers, `Read ${answers.length} written in for “${o.label}”`);
  }).join('');

  return `<div class="result">${head}${bars}${writeIns}</div>`;
}

// The average of a scale, leaving out anyone who chose an option instead of a number.
function average(q, list) {
  const numbers = list.map(r => r.answers[q.id]).filter(v => /^[1-5]$/.test(v)).map(Number);
  if (!numbers.length) return '';
  const mean = (numbers.reduce((a, b) => a + b, 0) / numbers.length).toFixed(1);
  return ` · average ${mean}${q.options.length > 5 ? ` from the ${numbers.length} who chose a number` : ''}`;
}

function answerList(answers, summary, open = false) {
  if (!answers.length) return '';
  return `
    <details${open ? ' open' : ''}>
      <summary>${esc(summary)}</summary>
      <ul class="free">${answers.map(a => `<li>${esc(a)}</li>`).join('')}</ul>
    </details>`;
}

/* ---------- CSV ---------- */

function downloadCsv() {
  const columns = [{ key: 'created_at', title: 'Submitted at', fromRow: true }];
  for (const q of survey.questions) {
    columns.push({ key: q.id, title: q.text });
    for (const o of q.options.filter(o => o.writeIn)) {
      columns.push({ key: o.key, title: `${q.text} — ${o.label} (written in)` });
    }
  }
  // Keep answers to questions that have since been removed from questions.txt.
  const known = new Set(columns.map(c => c.key));
  const extra = [...new Set(rows.flatMap(r => Object.keys(r.answers)))].filter(k => !known.has(k)).sort();
  extra.forEach(key => columns.push({ key, title: key }));

  const lines = [columns.map(c => csvCell(c.title)).join(',')];
  for (const r of rows) {
    lines.push(columns.map(c => csvCell(c.fromRow ? r[c.key] : r.answers[c.key])).join(','));
  }

  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `census-responses-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function csvCell(value) {
  if (value == null) return '';
  let text = Array.isArray(value) ? value.join('; ') : String(value);
  // Stop spreadsheet apps treating answers like "=SUM(...)" as formulas.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/* ---------- events ---------- */

$('login').addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target;
  const button = form.querySelector('button');
  button.disabled = true;
  $('login-error').textContent = '';
  try {
    const token = await db.signIn(form.email.value.trim(), form.password.value);
    sessionStorage.setItem(TOKEN_KEY, token);
    form.reset();
    await load(token);
  } catch (err) {
    $('login-error').textContent = err.message;
  } finally {
    button.disabled = false;
  }
});

$('filter').addEventListener('change', render);
$('csv').addEventListener('click', downloadCsv);
$('refresh').addEventListener('click', () => load(sessionStorage.getItem(TOKEN_KEY)));
$('signout').addEventListener('click', () => {
  sessionStorage.removeItem(TOKEN_KEY);
  rows = [];
  $('results').innerHTML = '';
  showLogin();
});
