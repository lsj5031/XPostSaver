// @ts-check

const EMBEDDED_TWEET_SELECTORS = [
  '[data-testid="testCondensedMedia"]',
  '[data-testid="embeddedTweet"]',
  'div[aria-label="Embedded Tweet"]',
  'div[aria-label="Embedded Post"]',
  'div[aria-label="Embedded post"]',
];

const GENERIC_CARD_SELECTOR = '[data-testid="card.wrapper"]';

export const ARTICLE_READ_VIEW_SELECTOR = 'article[data-testid="twitterArticleReadView"]';

/**
 * Long-form articles render the body inside a nested read-view article whose
 * action bar sits at the top of the article.
 *
 * @param {Element} element
 */
export function isArticleReadView(element) {
  return (
    typeof Element !== 'undefined' &&
    element instanceof Element &&
    element.matches(ARTICLE_READ_VIEW_SELECTOR)
  );
}

/** @param {Element} element */
export function isInsideEmbeddedTweet(element) {
  return EMBEDDED_TWEET_SELECTORS.some((selector) => !!element.closest(selector));
}

/** @param {Element} element */
function isInsideGenericCard(element) {
  return !!element.closest(GENERIC_CARD_SELECTOR);
}

/**
 * Select the native action group for one article. X can render groups for
 * embedded tweets and media cards inside the same article, so ownership and
 * group context are checked before scoring controls.
 *
 * @param {Element} tweetElement
 */
export function findActionBar(tweetElement) {
  if (!tweetElement || !tweetElement.querySelectorAll) return null;

  const isArticle = typeof Element !== 'undefined' && tweetElement instanceof Element && tweetElement.matches('article');
  const groups = Array.from(tweetElement.querySelectorAll('div[role="group"]')).filter((group) => {
    if (isArticle && group.closest('article') !== tweetElement) return false;
    return !isInsideEmbeddedTweet(group);
  });

  if (groups.length === 0) return null;

  // Prefer groups outside generic media cards. If X places the native action
  // bar inside a card, the fallback below still allows the best action group.
  const outsideCardGroups = groups.filter((group) => !isInsideGenericCard(group));
  const candidates = outsideCardGroups.length > 0 ? outsideCardGroups : groups;

  let bestGroup = null;
  let bestScore = -1;

  for (const group of candidates) {
    const hasReply = !!group.querySelector('[data-testid="reply"]');
    const hasRetweet = !!group.querySelector('[data-testid="retweet"]');
    const hasLike = !!group.querySelector('[data-testid="like"], [data-testid="unlike"]');
    const controlCount = Number(hasReply) + Number(hasRetweet) + Number(hasLike);

    if (controlCount === 0) continue;

    const score = controlCount + (hasReply ? 1 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestGroup = group;
    }
  }

  return bestGroup;
}

/** @param {Node} node */
export function getMutationArticle(node) {
  if (typeof Element === 'undefined' || !(node instanceof Element)) return null;
  return node.matches('article') ? node : node.closest('article');
}

/**
 * X's action group is a flex row whose native children grow to share the row
 * width. Appending our pills to that group makes them flex items too: they
 * steal width from reply/repost/like, move every native icon, and make the row
 * taller. Keep our controls in a separate container directly after the group so
 * X's own row keeps its native size, order and spacing.
 *
 * @param {Element} tweetElement
 * @param {Element} actionBar
 */
export function ensureActionControls(tweetElement, actionBar) {
  const parent = actionBar.parentElement;
  if (!parent || !tweetElement.matches('article')) return null;

  for (const container of tweetElement.querySelectorAll('.xps-actions')) {
    if (container.closest('article') !== tweetElement) continue;
    if (container.previousElementSibling === actionBar) return container;
  }

  const container = document.createElement('div');
  container.className = 'xps-actions';
  actionBar.insertAdjacentElement('afterend', container);
  return container;
}

/**
 * Remove buttons left in a replaced action bar while preserving buttons in
 * nested quoted articles.
 *
 * @param {Element} tweetElement
 * @param {Element} container
 */
export function removeStaleSaveButtons(tweetElement, container) {
  if (!tweetElement.matches('article')) return;

  for (const button of tweetElement.querySelectorAll('button.xps-save-btn')) {
    if (button.closest('article') !== tweetElement) continue;
    if (!container.contains(button)) button.remove();
  }
}

/**
 * Drop empty control containers left behind when X replaces an action bar.
 *
 * @param {Element} tweetElement
 * @param {Element} activeContainer
 */
export function removeStaleActionControls(tweetElement, activeContainer) {
  if (!tweetElement.matches('article')) return;

  for (const container of tweetElement.querySelectorAll('.xps-actions')) {
    if (container.closest('article') !== tweetElement) continue;
    if (container === activeContainer) continue;
    if (!container.querySelector('button.xps-save-btn, button.xps-fact-btn')) container.remove();
  }
}
