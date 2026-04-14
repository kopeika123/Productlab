export const AVITO_SELECTORS = {
  loginEmail: process.env.AVITO_LOGIN_EMAIL_SELECTOR ?? 'input[type="email"]',
  loginPassword: process.env.AVITO_LOGIN_PASSWORD_SELECTOR ?? 'input[type="password"]',
  loginSubmit: process.env.AVITO_LOGIN_SUBMIT_SELECTOR ?? 'button[type="submit"]',
  conversationSearch:
    process.env.AVITO_CONVERSATION_SEARCH_SELECTOR ??
    'input[placeholder*="Поиск"], input[aria-label*="Поиск"]',
  conversationItem:
    process.env.AVITO_CONVERSATION_ITEM_SELECTOR ??
    '[data-marker*="conversation"], [data-testid*="conversation"], a[href*="/messages/"]',
  messageItem:
    process.env.AVITO_MESSAGE_ITEM_SELECTOR ??
    '[data-marker*="message"], [data-testid*="message"], article, li',
  messageText:
    process.env.AVITO_MESSAGE_TEXT_SELECTOR ??
    '[data-marker*="text"], [data-testid*="text"], p, span',
  authMarker:
    process.env.AVITO_AUTH_MARKER_SELECTOR ??
    '[data-marker*="profile"], [data-testid*="profile"], nav',
};
