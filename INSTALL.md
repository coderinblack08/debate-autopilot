# Installing Debate Autopilot

This takes about five minutes. You need a Mac with macOS 13 or later, and an access code from
Kevin if you want the Claude features.

## 1. Download the app

Open the Apple menu and choose **About This Mac** to see which chip you have.

- **Apple M1 or later:** [Debate-Autopilot-Apple-Silicon.dmg](https://github.com/coderinblack08/debate-autopilot/releases/latest/download/Debate-Autopilot-Apple-Silicon.dmg)
- **Intel:** [Debate-Autopilot-Intel.dmg](https://github.com/coderinblack08/debate-autopilot/releases/latest/download/Debate-Autopilot-Intel.dmg)

## 2. Put it in Applications

Open the file you downloaded and drag **Debate Autopilot** into **Applications**. Don't run it
from the download window or your Downloads folder, because it can't update itself from there.

## 3. Open it for the first time

macOS blocks the app the first time, because it isn't registered with Apple. To allow it:

1. Open **Debate Autopilot** from Applications. When macOS says it can't verify the app, click
   **Done**.
2. Go to **System Settings → Privacy & Security** and scroll down to the message about Debate
   Autopilot.
3. Click **Open Anyway**, and enter your Mac password if it asks.

You only do this once.

## 4. Enter your access code

Two features use Claude: writing card extensions (⌘E) and matching 2AC answers to your blocks.
They need an access code, which the app asks for when it opens.

**Codes come from Kevin.** Ask him for one; there's no way to sign up for one yourself. Paste it
in and press **Save**.

- Your code includes **$10 of Claude use each month**, which Kevin pays for. You don't need a
  Claude account or a credit card.
- If you use it all, the Claude features stop until it resets on the 1st. Everything else keeps
  working.
- The code is yours alone. Anyone who has it spends your $10, so don't share it. If it gets out,
  ask Kevin for a new one.

**No code?** Click **Not now**. Flowing works without one. You can enter a code later from the
menu bar: **Debate Autopilot → Access Code or API Key…**

### Using your own Anthropic API key instead

If you already pay for the Anthropic API, paste your key in the same box. It starts with
`sk-ant-`, and you can make one at
[platform.claude.com](https://platform.claude.com/settings/keys). Anthropic bills you for what you
use, and the $10 limit doesn't apply. The key stays on your Mac and is only sent to Anthropic. A
Claude Pro or Max subscription doesn't include an API key.

## 5. Start flowing

Press **⌘N** for a new flow, then add an aff or neg sheet. **⌘K** lists everything the app can do,
with its shortcuts.

## Updates

When a new version is out, a blue **Update** button appears at the bottom of the window. Click it
and the app restarts in the new version, with your flows as you left them.

## Sending cards from CardMirror (optional)

1. Download [plugin.js](https://github.com/coderinblack08/debate-autopilot/releases/latest/download/plugin.js).
2. Open Debate Autopilot at least once.
3. In CardMirror, go to **Settings → Plugins → Load plugin from file…** and pick `plugin.js`.
4. Put your cursor in a card and press **⌥⌘F** to send it to your flow.

CardMirror forgets the plugin when it restarts, so repeat step 3 each time.
[More about the plugin](cardmirror-plugin/README.md).

## If something goes wrong

- **There's no Open Anyway button.** It only appears after macOS has blocked the app, so try to
  open the app again and then go back to Privacy & Security.
- **"That access code isn't valid."** Copy the whole code again, dashes included. If it still
  fails, ask Kevin for a new one.
- **"You've used this month's Claude allowance."** Wait for the 1st, ask Kevin to raise your limit,
  or enter your own API key.
- **"Couldn't reach the server."** Check your connection. Some school networks block it, so try a
  phone hotspot.
- **Anything else:** tell Kevin, or [open an issue](https://github.com/coderinblack08/debate-autopilot/issues).
