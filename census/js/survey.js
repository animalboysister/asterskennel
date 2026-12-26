/* The survey page: shows the questions one section at a time, keeps a draft,
   and sends the answers. */

const DRAFT_KEY = 'census-draft';
const form = $('census');
let survey;
let step = -1;      // which section is on screen, counting from 0 (-1 is the start page)
let steppedAt = 0;  // when it last changed
let open = [];      // the sections with something to ask this person

start();

async function start() {
  try {
    survey = await loadSurvey();
  } catch (err) {
    $('title').textContent = 'The census couldn’t load';
    notice('error', location.protocol === 'file:'
      ? 'This page has to be opened through a web server rather than as a file. See “Trying it on your computer” in README.md.'
      : esc(err.message));
    return;
  }

  const title = survey.title || 'Community census';
  document.title = title;
  $('title').textContent = title;
  $('intro').innerHTML = paragraphs(survey.intro);

  if (survey.errors.length) {
    notice('error', `<strong>questions.txt needs fixing:</strong><ul>${survey.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>`);
  }
  if (!db.configured()) {
    notice('warn', '<strong>Not connected to Supabase yet.</strong> Fill in config.js. Until then, answers can’t be sent.');
  }
  if (alreadySent()) {
    notice('info', '<strong>You’ve already taken part, thank you!</strong> Each device can only send one response.');
    $('adults').hidden = true;
    $('begin').hidden = true;
  }

  if (CENSUS_CONFIG.lastYearResults) {
    $('last-results').href = CENSUS_CONFIG.lastYearResults;
    $('last-results').hidden = false;
  }

  $('sections').innerHTML = survey.sections.map(renderSection).join('');
  renderSteps();

  restoreDraft();
  refresh();

  // After a refresh, stay on the same section. Anyone starting fresh gets the start page.
  history.scrollRestoration = 'manual';
  const started = Object.keys(collect()).length > 0;
  if (!started) history.replaceState(null, '', location.pathname + location.search);
  showStep(stepFromUrl());
}

// Each device can send one response. It's remembered in the browser under the census's
// title, so next year's census starts afresh. Changing the title lets people answer again.
function doneKey() {
  return `census-submitted-${slugify(survey.title)}`;
}

function alreadySent() {
  return Boolean(localStorage.getItem(doneKey()));
}

/* ---------- drawing ---------- */

function renderSection(section, i) {
  return `
    <section class="section" tabindex="-1" aria-label="${esc(sectionName(section, i))}" hidden>
      <p class="eyebrow part"></p>
      ${section.title ? `<h2>${inline(section.title)}</h2>` : ''}
      ${paragraphs(section.intro, 'section-intro')}
      ${section.questions.map(renderQuestion).join('')}
    </section>`;
}

function sectionName(section, i) {
  return section.title || `Part ${i + 1}`;
}

function renderSteps() {
  $('steps').innerHTML = survey.sections.map((s, i) => {
    const name = esc(sectionName(s, i));
    return `<button type="button" class="step" data-step="${i}" title="${name}" aria-label="${name}"></button>`;
  }).join('');
}

function renderQuestion(q) {
  const id = `q-${q.id}`;
  const req = q.required ? '<span class="req">Required</span>' : '';
  const hintText = q.hint.length ? q.hint : q.type === 'checkbox' ? ['Choose as many as apply.'] : [];
  const hint = hintText.length ? `<div class="hint" id="${id}-hint">${paragraphs(hintText)}</div>` : '';
  const describedBy = hintText.length ? ` aria-describedby="${id}-hint"` : '';
  const missing = '<p class="missing-msg">Please answer this question.</p>';

  if (q.type === 'text' || q.type === 'paragraph') {
    const field = q.type === 'text'
      ? `<input type="text" id="${id}-input" name="${q.id}" maxlength="500"${describedBy}>`
      : `<textarea id="${id}-input" name="${q.id}" rows="4" maxlength="5000"${describedBy}></textarea>`;
    return `
      <div class="question" id="${id}">
        <label class="prompt" for="${id}-input">${inline(q.text)}${req}</label>
        ${hint}${field}${missing}
      </div>`;
  }

  if (q.type === 'country') {
    return `
      <div class="question" id="${id}">
        <label class="prompt" for="${id}-input">${inline(q.text)}${req}</label>
        ${hint}
        <div class="combo">
          <input type="text" class="country" id="${id}-input" name="${q.id}" maxlength="100" autocomplete="off" spellcheck="false"
            role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-list"${describedBy}>
          <ul class="suggestions" id="${id}-list" role="listbox" aria-label="Suggestions" hidden></ul>
        </div>
        ${missing}
      </div>`;
  }

  const options = q.type === 'scale'
    ? renderScale(q) + q.options.slice(5).map(o => renderOption(q, o)).join('')
    : q.options.map(o => renderOption(q, o)).join('');
  const clear = q.type !== 'checkbox' && !q.required
    ? '<button type="button" class="clear">Clear my answer</button>' : '';

  return `
    <fieldset class="question" id="${id}"${describedBy}>
      <legend class="prompt">${inline(q.text)}${req}</legend>
      ${hint}
      <div class="options">${options}</div>
      ${clear}${missing}
    </fieldset>`;
}

function renderOption(q, o) {
  return `
    <label class="option">
      <input type="${q.type === 'checkbox' ? 'checkbox' : 'radio'}" name="${q.id}" value="${esc(o.label)}">
      <span>${inline(o.label)}</span>
      ${o.writeIn ? `<input type="text" class="write-in" name="${o.key}" maxlength="200" placeholder="Please specify" aria-label="${esc(o.label)} — please specify">` : ''}
    </label>`;
}

// The numbers 1 to 5 in a row, with what the two ends mean underneath.
function renderScale(q) {
  const numbers = q.options.slice(0, 5).map(o => `
    <label class="option">
      <input type="radio" name="${q.id}" value="${o.label}"${o.meaning ? ` aria-label="${esc(`${o.label}, ${o.meaning}`)}"` : ''}>
      <span>${o.label}</span>
    </label>`).join('');
  const [low, high] = [q.options[0].meaning, q.options[4].meaning];
  const ends = low || high
    ? `<div class="scale-ends" aria-hidden="true"><span>${inline(low || '')}</span><span>${inline(high || '')}</span></div>` : '';
  return `<div class="scale">${numbers}</div>${ends}`;
}

/* ---------- moving between sections ---------- */

// The section is kept in the address (#part-2) so the browser's back button works.
// Without one, it's the start page.
function stepFromUrl() {
  if (alreadySent()) return -1;
  const n = Number(location.hash.replace('#part-', ''));
  return n ? open.filter(i => i < n).pop() ?? open[0] ?? -1 : -1;
}

function goTo(n) {
  if (n === step) return;
  history.pushState(null, '', n < 0 ? location.pathname + location.search : `#part-${n + 1}`);
  showStep(n);
  (n < 0 ? $('begin') : form.querySelectorAll('.section')[n]).focus({ preventScroll: true });
}

function showStep(n) {
  step = n;
  steppedAt = Date.now();
  form.querySelectorAll('.section').forEach((s, i) => { s.hidden = i !== n; });

  // The full introduction only shows on the start page.
  $('start').hidden = n >= 0;
  form.hidden = n < 0;
  document.body.classList.toggle('cover', n < 0);
  document.body.classList.toggle('underway', n >= 0);
  refresh();
  setError('');
  window.scrollTo(0, 0);
}

// Shows and hides "(only if …)" questions to match the answers so far. A section
// with nothing left to ask is skipped, so the section names and buttons update too.
function refresh() {
  const answers = collect();
  for (const q of survey.questions) $(`q-${q.id}`).hidden = !isShown(q, answers);

  open = survey.sections
    .map((s, i) => (!s.questions.length || s.questions.some(q => isShown(q, answers)) ? i : -1))
    .filter(i => i >= 0);
  const position = open.indexOf(step);
  const last = position >= open.length - 1;

  $('steps').hidden = open.length < 2;
  form.querySelectorAll('.step').forEach((b, i) => {
    b.hidden = !open.includes(i);
    b.classList.toggle('reached', i <= step);
    if (i === step) b.setAttribute('aria-current', 'step');
    else b.removeAttribute('aria-current');
  });
  form.querySelectorAll('.part').forEach((p, i) => {
    p.textContent = `Part ${open.indexOf(i) + 1} of ${open.length}`;
    p.hidden = open.length < 2;
  });
  $('next').hidden = last;
  $('submit').hidden = !last;
}

// Highlights unanswered required questions. Returns true if there were none.
function checkRequired(questions) {
  const answers = collect();
  form.querySelectorAll('.question.missing').forEach(q => q.classList.remove('missing'));
  const missing = questions.filter(q => q.required && isShown(q, answers) && !hasAnswer(answers, q));
  if (!missing.length) return true;

  goTo(survey.sections.findIndex(s => s.questions.includes(missing[0])));
  missing.forEach(q => $(`q-${q.id}`).classList.add('missing'));
  setError(missing.length === 1
    ? 'One required question still needs an answer.'
    : `${missing.length} required questions still need answers.`);
  const first = $(`q-${missing[0].id}`);
  first.scrollIntoView({ block: 'center' });
  first.querySelector('input, textarea').focus({ preventScroll: true });
  return false;
}

$('begin').addEventListener('click', () => goTo(open[0] ?? 0));

$('back').addEventListener('click', () => goTo(open[open.indexOf(step) - 1] ?? -1));

$('next').addEventListener('click', () => {
  if (checkRequired(survey.sections[step].questions)) goTo(open[open.indexOf(step) + 1]);
});

$('steps').addEventListener('click', e => {
  const button = e.target.closest('.step');
  if (button) goTo(Number(button.dataset.step));
});

window.addEventListener('popstate', () => {
  if (survey && $('thanks').hidden) showStep(stepFromUrl());
});

/* ---------- answers ---------- */

// Only includes questions this person is being asked: if they change an earlier
// answer, follow-ups that disappear aren't saved or sent.
function collect() {
  const data = new FormData(form);
  const answers = {};
  for (const q of survey.questions) {
    if (!isShown(q, answers)) continue;
    if (q.type === 'checkbox') {
      const chosen = data.getAll(q.id);
      if (chosen.length) answers[q.id] = chosen;
    } else {
      const value = (data.get(q.id) || '').trim();
      if (value) answers[q.id] = value;
    }
    for (const o of q.options) {
      if (!o.writeIn) continue;
      const chosen = [].concat(answers[q.id] || []).includes(o.label);
      const text = (data.get(o.key) || '').trim();
      if (chosen && text) answers[o.key] = text;
    }
  }
  return answers;
}

function saveDraft() {
  localStorage.setItem(DRAFT_KEY, JSON.stringify(collect()));
}

function restoreDraft() {
  let draft;
  try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY)) || {}; } catch { draft = {}; }
  for (const field of form.elements) {
    if (!field.name || !(field.name in draft)) continue;
    const saved = draft[field.name];
    if (field.type === 'radio' || field.type === 'checkbox') {
      field.checked = [].concat(saved).includes(field.value);
    } else {
      field.value = saved;
    }
  }
}

/* ---------- interaction ---------- */

form.addEventListener('input', e => {
  const field = e.target;
  const option = field.closest('.option');

  // Typing in a write-in box selects its option.
  if (field.classList.contains('write-in') && field.value.trim()) {
    option.querySelector('input:not(.write-in)').checked = true;
  }
  // Choosing a write-in option moves you to its box.
  if (!field.classList.contains('write-in') && field.checked && option) {
    option.querySelector('.write-in')?.focus();
  }

  field.closest('.question')?.classList.remove('missing');
  refresh();
  saveDraft();
});

form.addEventListener('click', e => {
  if (!e.target.matches('.clear')) return;
  e.target.closest('.question').querySelectorAll('input[type=radio]').forEach(r => { r.checked = false; });
  refresh();
  saveDraft();
});

// Pressing Enter in a field shouldn't send the whole census by accident.
form.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('input')) e.preventDefault();
});

form.addEventListener('submit', async e => {
  e.preventDefault();
  // Ignore the second half of a double-click on Next.
  if (survey.sections.length > 1 && Date.now() - steppedAt < 500) return;

  const button = $('submit');
  const answers = collect();
  setError('');
  if (!checkRequired(survey.questions)) return;
  if (!Object.keys(answers).length) return setError('Please answer at least one question before sending.');
  if (form.elements.x_hpt.value) return showThanks(); // a bot filled in the hidden field
  if (alreadySent()) return setError('A response has already been sent from this device, so this one can’t be sent.');
  if (!db.configured()) return setError('This census isn’t connected to a database yet, so answers can’t be sent.');

  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    await db.insert(answers);
  } catch (err) {
    setError(`Sorry, your answers couldn’t be sent (${err.message}). They’re still saved on this device, so please try again in a moment!`);
    button.disabled = false;
    button.textContent = 'Send my answers';
    return;
  }

  localStorage.removeItem(DRAFT_KEY);
  localStorage.setItem(doneKey(), new Date().toISOString());
  showThanks();
});

function setError(message) {
  $('form-error').textContent = message;
}

function showThanks() {
  form.hidden = true;
  history.replaceState(null, '', location.pathname + location.search);
  $('notices').innerHTML = '';
  $('thanks-message').textContent = CENSUS_CONFIG.thankYou;
  $('thanks').hidden = false;
  window.scrollTo(0, 0);
}
