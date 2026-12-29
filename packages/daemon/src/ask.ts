import { execFile } from 'node:child_process';

const window = `activate
  set said to display dialog "A browser on this Mac wants to open the Agent Control Centre. Its page shows the number " & theNumber & "." & return & return & "Allow it only if you have just opened that page yourself. It can then read what your agents write, send them prompts and give permissions." with title "Agent Control Centre" buttons {"Refuse", "Allow"} cancel button "Refuse" with icon caution giving up after 90`;
/** The answer has a name, because AppleScript forgets `result` as soon as it was used once. */
export const script = (question = window) => `on run {theNumber}
  ${question}
  if gave up of said then return "late"
  return button returned of said
end run`;
/** What AppleScript reports for the cancel button. */
const refused = /\(-128\)\s*$/;

/**
 * A window of macOS itself: it is there without any page open, and only a program that may control the screen could press its buttons.
 * It fails if the question could not be asked, which is not a refusal. Tests put an answer in place of the window.
 */
export const askOnMac = (number: string, question?: string): Promise<boolean> =>
  new Promise((done, fail) => execFile('osascript', ['-e', script(question), number], (error, out, problem) => {
    if (error && !refused.test(problem)) fail(new Error(`The question could not be asked: ${problem.trim() || error.message}`));
    else done(!error && out.trim() === 'Allow');
  }));

/** `start`: where the window opens, if anywhere in particular. */
export const chooser = `on run {theStart}
  activate
  if theStart is "" then
    set chosen to choose folder with prompt "Choose the folder of the project"
  else
    set chosen to choose folder with prompt "Choose the folder of the project" default location (POSIX file theStart)
  end if
  return POSIX path of chosen
end run`;
/** One path on each line. A name cannot have a line break in a prompt anyway. */
export const filePicker = `on run {theStart}
  activate
  if theStart is "" then
    set chosen to choose file with prompt "Choose files for the agent" with multiple selections allowed
  else
    set chosen to choose file with prompt "Choose files for the agent" default location (POSIX file theStart) with multiple selections allowed
  end if
  set paths to {}
  repeat with one in chosen
    set end of paths to POSIX path of one
  end repeat
  set text item delimiters to linefeed
  return paths as text
end run`;
/**
 * The window in which one chooses a folder in every Mac app; it can also make a new one. A web page cannot
 * do this by itself: what a browser lets a user choose there, it only gives the page without its path.
 * Null if nothing was chosen.
 */
export const chooseOnMac = (start: string, signal?: AbortSignal): Promise<string | null> => inWindow(chooser, start, signal).then((said) => said.replace(/(.)\/$/, '$1') || null);
/** The same for files. None if nothing was chosen. */
export const chooseFilesOnMac = (start: string, signal?: AbortSignal): Promise<string[]> => inWindow(filePicker, start, signal).then((said) => said.split('\n').filter(Boolean));
/** What was chosen, or nothing. */
const inWindow = (window: string, start: string, signal?: AbortSignal): Promise<string> =>
  new Promise((done, fail) => execFile('osascript', ['-e', window, start], { ...(signal ? { signal } : {}) }, (error, out, problem) => {
    if (error && !signal?.aborted && !refused.test(problem)) fail(new Error(`The window could not be opened: ${problem.trim() || error.message}`));
    else done(error ? '' : out.trim());
  }));
