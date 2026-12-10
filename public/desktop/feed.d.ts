// Types for feed.js, the desktop page's plain-JavaScript reads (its tests import it).
export declare const RELEASE_HOST: string;
export declare const FEED_URL: string;
export interface Release {
  version: string;
  url: string;
  file: string;
  sumsUrl: string;
}
export declare function readFeed(feed: unknown): Release | null;
export declare function readSum(text: string, file: string): string | null;
