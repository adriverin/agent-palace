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
