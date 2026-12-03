export type CompanionRun = { command: string; lines: readonly [string, ...string[]]; terminalInput?: true };

export const TERMINAL_OUTPUT_DELAY = 0.36;
export const TERMINAL_OUTPUT_RATE = 62;

export function terminalOutputLength(lines: CompanionRun['lines']): number {
  return lines.reduce((count, line) => count + line.length, lines.length - 1);
}

export const COMPANION_RUN_EXAMPLES = [
  { command: './fufu --self-test', lines: ['Checking keyboard…', 'Checking mouse…'] },
  { command: 'make preview', lines: ['Compiling sprites…', 'Preparing preview…'] },
  { command: './fufu --check-assets', lines: ['Loading sprites…', 'Checking layers…'] },
] as const satisfies readonly CompanionRun[];

export type WritingStroke = { vk: number; text: string; shift?: boolean };

const PUNCTUATION: Partial<Record<string, Omit<WritingStroke, 'text'>>> = {
  '+': { vk: 0xbb, shift: true },
  ':': { vk: 0xba, shift: true },
  ';': { vk: 0xba },
  '<': { vk: 0xbc, shift: true },
  '=': { vk: 0xbb },
  '_': { vk: 0xbd, shift: true },
};

function writingStrokes(text: string): WritingStroke[] {
  return [...text].map((character, index) => ({
    ...(PUNCTUATION[character] ?? {
      vk: character.toUpperCase().charCodeAt(0),
      shift: /[A-Z]/.test(character),
    }),
    text: text.slice(0, index + 1),
  }));
}

type WritingExample = {
  before: readonly string[];
  after: readonly string[];
  strokes: readonly WritingStroke[];
  run: CompanionRun;
};

const PRINCESS_COMMAND = 'whoami';

export const COMPANION_WRITING = {
  startup: {
    before: ['#include <iostream>', 'int main() {', '  const char* boot_msg =', '    "ミク、起動！";'],
    after: ['}'],
    strokes: writingStrokes('std::cout << boot_msg;'),
    run: { command: './fufu', lines: ['ミク、起動！'] },
  },
  princess: {
    before: [],
    after: [],
    strokes: writingStrokes(PRINCESS_COMMAND),
    run: { command: PRINCESS_COMMAND, lines: ['世界で一番おひめさま！'], terminalInput: true },
  },
  negi: {
    before: ['#include <iostream>', 'int main() {', '  int negi = 0;'],
    after: ['  if (negi) std::cout <<', '    "ネギ補給、完了！";', '}'],
    strokes: writingStrokes('negi += 1;'),
    run: { command: './fufu', lines: ['ネギ補給、完了！'] },
  },
} satisfies Record<string, WritingExample>;

export type WritingVariant = keyof typeof COMPANION_WRITING;
export const WRITING_VARIANTS = Object.keys(COMPANION_WRITING) as WritingVariant[];
