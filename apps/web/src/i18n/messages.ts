import type { AbstractIntlMessages } from "use-intl";
import type { IntlSnapshot } from "@deniai/i18n/extracted";
import type { AppLocale } from "@deniai/i18n/locales";

const catalogs = import.meta.glob<{ default: Record<string, string> }>("../../messages/*.json");

const cache = new Map<AppLocale, AbstractIntlMessages>();

/**
 * Untranslated entries are written as "" by the message extractor; dropping
 * them lets use-intl fall back to the inline source message.
 */
function withoutEmptyMessages(catalog: Record<string, string>): AbstractIntlMessages {
  return Object.fromEntries(Object.entries(catalog).filter(([, message]) => message !== ""));
}

export async function loadMessages(locale: AppLocale): Promise<AbstractIntlMessages> {
  const cached = cache.get(locale);
  if (cached) {
    return cached;
  }
  const load = catalogs[`../../messages/${locale}.json`];
  if (!load) {
    throw new Error(`Missing message catalog for locale "${locale}"`);
  }
  const messages = withoutEmptyMessages((await load()).default);
  cache.set(locale, messages);
  return messages;
}

/**
 * The catalog of a locale that `loadMessages()` already resolved, for code that
 * cannot await (rendering, route `head`). The root route's `beforeLoad` loads the
 * active locale before anything renders, and the router's `hydrate` does so in the
 * browser, so the catalog itself never travels in the HTML document.
 */
export function loadedMessages(locale: AppLocale): AbstractIntlMessages {
  return cache.get(locale) ?? {};
}

/** Locale and messages for `getExtracted()` in a route `head`: `routeIntl(match.context.intl)`. */
export function routeIntl(intl: { locale: AppLocale }): IntlSnapshot {
  return { locale: intl.locale, messages: loadedMessages(intl.locale) };
}
