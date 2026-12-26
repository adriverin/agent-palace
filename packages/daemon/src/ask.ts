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
/**
 * The window in which one chooses a folder in every Mac app; it can also make a new one. A web page cannot
 * do this by itself: what a browser lets a user choose there, it only gives the page without its path.
 * Null if nothing was chosen.
 */
export const chooseOnMac = (start: string, signal?: AbortSignal): Promise<string | null> =>
  new Promise((done, fail) => execFile('osascript', ['-e', chooser, start], { ...(signal ? { signal } : {}) }, (error, out, problem) => {
    if (error && !signal?.aborted && !refused.test(problem)) fail(new Error(`The window could not be opened: ${problem.trim() || error.message}`));
    else done(error ? null : out.trim().replace(/(.)\/$/, '$1') || null);
  }));
