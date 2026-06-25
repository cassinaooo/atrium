// The boot-time prompt SEQUENCER. Pure, so the "at most one prompt per launch"
// guarantee is unit-testable. This is the single place that orders the app's
// boot-time interruptions, so a new prompt is added here rather than mounting
// itself independently (which is how the install + notification prompts could
// otherwise collide / stack).
//
// Today there are two boot prompts; install wins when both are eligible because
// installing is the precondition for iOS push anyway (install-then-notify funnel),
// and the notification explainer simply gets its turn on the next eligible boot.

export type BootPrompt = "install" | "notif" | null;

export function pickBootPrompt(i: {
  installEligible: boolean;
  notifEligible: boolean;
}): BootPrompt {
  if (i.installEligible) return "install";
  if (i.notifEligible) return "notif";
  return null;
}
