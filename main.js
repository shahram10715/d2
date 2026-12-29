'use strict';

const MIN_WORDS = 5000;
const MAX_WORDS = 12000;
const BLANK_COUNT = 6;
const MAX_ARTICLE_ATTEMPTS = 25;

let wordListPromise = null;
let nwords = MIN_WORDS;

const elements = {};

document.addEventListener('DOMContentLoaded', () => {
  elements.wordCount = document.getElementById('nwords');
  elements.newTest = document.getElementById('new-test');
  elements.showAnswer = document.getElementById('show-answer');
  elements.status = document.getElementById('status');
  elements.question = document.getElementById('question');
  elements.answer = document.getElementById('answer');
  elements.source = document.getElementById('source');

  elements.newTest.addEventListener('click', main);
  elements.showAnswer.addEventListener('click', showAnswer);
  elements.wordCount.addEventListener('change', changeNumber);

  // Event delegation keeps generated blank inputs free of inline JavaScript.
  elements.question.addEventListener('input', event => {
    if (event.target.matches('input.blank') && event.target.value) {
      const blanks = Array.from(elements.question.querySelectorAll('input.blank'));
      const index = blanks.indexOf(event.target);
      if (index >= 0 && index < blanks.length - 1) blanks[index + 1].focus();
    }
  });

  elements.question.addEventListener('keydown', event => {
    if (event.target.matches('input.blank') &&
        event.key === 'Backspace' &&
        event.target.value === '') {
      const blanks = Array.from(elements.question.querySelectorAll('input.blank'));
      const index = blanks.indexOf(event.target);
      if (index > 0) blanks[index - 1].focus();
    }
  });

  main();
});

function showAnswer() {
  elements.answer.hidden = false;
}

function changeNumber() {
  const requested = Number.parseInt(elements.wordCount.value, 10);
  nwords = Number.isFinite(requested)
    ? Math.min(MAX_WORDS, Math.max(MIN_WORDS, requested))
    : MIN_WORDS;
  elements.wordCount.value = String(nwords);
}

// Wikimedia REST API: redirects to a random article summary.
async function getRandomPage() {
  const url = 'https://en.wikipedia.org/api/rest_v1/page/random/summary';
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    throw new Error(`Wikipedia returned HTTP ${response.status}.`);
  }

  const page = await response.json();

  if (!page || typeof page.extract !== 'string' || !page.extract.trim()) {
    throw new Error('Wikipedia returned an article without a usable text extract.');
  }

  if (page.type === 'disambiguation') {
    throw new Error('Wikipedia returned a disambiguation page. Please try again.');
  }

  return {
    title: page.title || 'Wikipedia article',
    extract: page.extract.trim(),
    url: page.content_urls?.desktop?.page || 'https://en.wikipedia.org/'
  };
}

async function getWiki() {
  if (!wordListPromise) {
    wordListPromise = fetch('enwiki.txt')
      .then(response => {
        if (!response.ok) {
          throw new Error(`Could not load enwiki.txt (HTTP ${response.status}).`);
        }
        return response.text();
      })
      .then(text => {
        const lines = text
          .split(/\r?\n/)
          .map(line => line.trim())
          .filter(Boolean);

        // The original enwiki.txt format has a header on its first line.
        if (lines.length > 0) lines.shift();

        if (lines.length < MIN_WORDS) {
          throw new Error(
            `enwiki.txt contains only ${lines.length} usable entries after its header. ` +
            `At least ${MIN_WORDS} are required.`
          );
        }
        return lines;
      })
      .catch(error => {
        wordListPromise = null; // Permit retry after a failed download.
        throw error;
      });
  }

  return wordListPromise;
}

function normalizeWord(token) {
  return token
    .toLocaleLowerCase('en')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

function removingIndex(paragraph, vocabulary) {
  const vocabularySet = new Set(vocabulary.map(normalizeWord).filter(Boolean));
  const indexes = [];

  paragraph.forEach((token, index) => {
    const normalized = normalizeWord(token);
    if (Array.from(normalized).length >= 2 && vocabularySet.has(normalized)) {
      indexes.push(index);
    }
  });

  return indexes;
}

function getRandom(array, count) {
  if (count > array.length) {
    throw new RangeError('There are not enough matching words to create this exercise.');
  }

  const shuffled = array.slice();
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(Math.random() * (shuffled.length - i));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, count);
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function replaceBlank(token) {
  const characters = Array.from(token);
  const letterIndexes = [];

  characters.forEach((character, index) => {
    if (/\p{L}/u.test(character)) letterIndexes.push(index);
  });

  // Keep the first half of the letters visible and blank the rest.
  const visibleCount = Math.ceil(letterIndexes.length / 2);
  const hiddenIndexes = new Set(letterIndexes.slice(visibleCount));

  return characters.map((character, index) => {
    if (!hiddenIndexes.has(index)) return escapeHTML(character);
    return '<input class="blank" type="text" maxlength="1" ' +
      'aria-label="Missing letter" autocomplete="off" autocapitalize="off">';
  }).join('');
}

function makeQuestion(paragraph, randomIndexes) {
  // A new array is produced; the original paragraph remains unchanged.
  const indexesToBlank = new Set(randomIndexes);

  return paragraph.map((word, index) =>
    indexesToBlank.has(index) ? replaceBlank(word) : escapeHTML(word)
  );
}

async function main() {
  elements.showAnswer.disabled = true;
  elements.showAnswer.textContent = 'Show answer';
  elements.answer.hidden = true;
  elements.answer.textContent = '';
  elements.source.replaceChildren();
  elements.question.textContent = '';
  elements.status.textContent = 'Loading a Wikipedia article…';
  elements.newTest.disabled = true;

  try {
    changeNumber();

    const vocabulary = await getWiki();
    const questionWords = vocabulary.slice(0, nwords);

    let page = null;
    let paragraph = [];
    let matchingIndexes = [];

    for (let attempt = 1; attempt <= MAX_ARTICLE_ATTEMPTS; attempt++) {
      elements.status.textContent =
        `Finding a suitable article… (attempt ${attempt} of ${MAX_ARTICLE_ATTEMPTS})`;

      try {
        page = await getRandomPage();
      } catch (error) {
        // Retry unsuitable random pages, but don't hide network/API failures.
        if (attempt === MAX_ARTICLE_ATTEMPTS) throw error;
        continue;
      }

      paragraph = page.extract.split(/\s+/).filter(Boolean);
      matchingIndexes = removingIndex(paragraph, questionWords);

      if (matchingIndexes.length >= BLANK_COUNT) break;
    }

    if (matchingIndexes.length < BLANK_COUNT) {
      throw new Error(
        'Could not find an article with enough words from your vocabulary list. ' +
        'Try increasing the vocabulary size or check enwiki.txt.'
      );
    }

    const chosenIndexes = getRandom(matchingIndexes, BLANK_COUNT);

    // Keep the answer as text, never interpret Wikipedia content as HTML.
    elements.answer.textContent = paragraph.join(' ');
    elements.question.innerHTML = makeQuestion(paragraph, chosenIndexes).join(' ');

    const sourceLink = document.createElement('a');
    sourceLink.href = page.url;
    sourceLink.target = '_blank';
    sourceLink.rel = 'noopener noreferrer';
    sourceLink.textContent = `Source: ${page.title} (Wikipedia)`;
    elements.source.appendChild(sourceLink);

    elements.status.textContent = 'Complete the missing letters in the six words.';
    elements.showAnswer.disabled = false;

    const firstBlank = elements.question.querySelector('input.blank');
    if (firstBlank) firstBlank.focus();
  } catch (error) {
    console.error(error);
    elements.status.textContent = `Unable to create a test: ${error.message}`;
  } finally {
    elements.newTest.disabled = false;
  }
}
