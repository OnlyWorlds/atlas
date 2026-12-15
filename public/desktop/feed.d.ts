// Types for feed.js, the desktop page's plain-JavaScript reads (its tests import it).
export declare const RELEASE_HOST: string;
export declare const FEED_URL: string;
export interface Release {
  version: string;
  url: string;
  file: string;
  sumsUrl: string;
}
/** A build the page links: Windows' installer, the Linux AppImage or the Linux .deb. */
export type Kind = 'windows' | 'appimage' | 'deb';
export declare function readFeed(feed: unknown, kind?: Kind): Release | null;
export declare function readSum(text: string, file: string): string | null;
