import type { ImportOptions, ImportVariables } from "../api/datasets";
import type { EngineChoice, FileSeparators, FolderFile } from "../api/types";
import { readOptionsOf, separatorOf } from "./ReadForm";
import type { SampleDraft, SampleRequest } from "./sampleDraft";

/** Core file types, in the order they are configured. */
export const FILE_TYPES = ["csv", "excel", "json", "parquet", "pickle"] as const;
export type FileType = (typeof FILE_TYPES)[number];

/** How files are read, as the form holds it: of all the files of a type, or of one with options of its own. */
export interface ReadChoice {
  /** As written: ``""`` = the one of the extension. */
  sep: string;
  encoding: string;
  sheet: string;
  engine: EngineChoice;
  sample: SampleDraft | null;
  /** The rows ``sample`` asks for; null when they are not valid, undefined when none were chosen. */
  request?: SampleRequest | null;
}

export const defaultChoice = (engine: EngineChoice): ReadChoice => ({ sep: "", encoding: "", sheet: "", engine, sample: null });

export function choiceOptions(fileType: string, choice: ReadChoice, trusted: boolean): ImportOptions | null {
  if (choice.request === null) return null;
  return readOptionsOf(fileType, { ...choice, separator: separatorOf(choice.sep) }, trusted);
}

/** The request that imports ``file``; null when its options are not valid (or it is a pickle not trusted yet). */
export function importRequest(
  file: FolderFile, choice: ReadChoice, trusted: boolean, rest: { name: string; copy: boolean; activate: boolean },
): ImportVariables | null {
  const options = choiceOptions(file.file_type, choice, trusted);
  if (!options) return null;
  return { path: file.path, ...rest, engine: choice.engine, ...options, ...(choice.request ? { sample: choice.request } : {}) };
}

/** The separator the first lines of a file show, when it is not the one ``choice`` reads it with. */
export function otherSeparator(choice: ReadChoice, found: FileSeparators | undefined): string | null {
  const chosen = separatorOf(choice.sep);
  if (!found?.detected || chosen === null) return null;
  return (chosen || found.separator) === found.detected ? null : found.detected;
}

/** A few of the names, for a message. */
export const listed = (names: string[]) => names.slice(0, 5).join(", ") + (names.length > 5 ? "…" : "");

export function stem(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * The dataset name of each file (by path): its own without the extension. Files that share it are told apart by their
 * subfolder ("2025 - january") and, in the same one, by their extension ("sales (xlsx)").
 */
export function defaultNames(files: FolderFile[]): Record<string, string> {
  const repeated = (names: string[]) => {
    const seen = new Map<string, number>();
    names.forEach((name) => seen.set(name.toLowerCase(), (seen.get(name.toLowerCase()) ?? 0) + 1));
    return (name: string) => seen.get(name.toLowerCase())! > 1;
  };
  let names = files.map((file) => stem(file.name));
  let shared = repeated(names);
  names = names.map((name, i) => (shared(name) ? stem(files[i].relative_path).split("/").join(" - ") : name));
  shared = repeated(names);
  names = names.map((name, i) => (shared(name) ? `${name} (${files[i].name.slice(stem(files[i].name).length + 1)})` : name));
  return Object.fromEntries(files.map((file, i) => [file.path, names[i]]));
}
