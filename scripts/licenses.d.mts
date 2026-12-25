// Types for licenses.mjs, plain JavaScript because the desktop app's build runs it in Node as it is.
import type { Plugin } from 'vite';
export interface LicenceFile { file: string; text: string }
export interface Licensed { name: string; version: string; license: string; source: string; files: LicenceFile[] }
/** A font kept as files in the repository: `at` matches its path from the root, `file` is its licence's text. */
export interface OwnFont { at: RegExp; name: string; version: string; license: string; source: string; file: string }
export declare const TEXTS: Record<string, string>;
export declare function mitText(copyright: string): string;
export declare function tidy(text: string): string;
export declare function isLicence(name: string): boolean;
export declare function licenceFiles(dir: string): LicenceFile[];
export declare function hasLicence(files: LicenceFile[]): boolean;
export declare function packageDir(name: string, from: string): string | null;
export declare function isOutside(file: string, root: string): boolean;
export declare function readPackage(dir: string, texts?: Record<string, string>): Licensed;
export declare function checked(p: Licensed): Licensed;
export declare function packagesOf(ids: Iterable<string>, o: { root: string; own?: OwnFont[]; texts?: Record<string, string> }): Licensed[];
export declare function workerPackages(outDir: string, o: { root: string; texts?: Record<string, string> }): Licensed[];
export declare function renderLicenses(head: string, packages: Licensed[]): string;
export declare function licensesPlugin(o: { head: string; own?: OwnFont[]; texts?: Record<string, string>; file?: string }): Plugin;
