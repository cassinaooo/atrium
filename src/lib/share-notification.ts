// The user-facing text of a "someone shared something with you" notification.
// Pure + isomorphic (no DB/SDK) so it can be unit-tested for exactness and
// reused anywhere. Format is a product contract — keep it verbatim:
//
//   "{name} shared a {snippet|link|list} with you: {title}"
//   e.g. "Ana shared a link with you: The Bitter Lesson"
//
// {name} is the sender's FIRST name (firstName()), matching the "Shared by …"
// card attribution. {snippet|link|list} is the item_type. {title} is the
// snapshot title from the share payload (a list's title is its name).

import { firstName } from "./display-name";
import type { ShareItemType } from "./share-payload";

export interface ShareNotificationInput {
  sender_name: string | null;
  item_type: ShareItemType;
  payload: { title?: string | null };
}

export function formatShareNotification(input: ShareNotificationInput): string {
  const who = firstName(input.sender_name);
  const kind =
    input.item_type === "snippet" ? "snippet" : input.item_type === "list" ? "list" : "link";
  const title = input.payload?.title ?? "";
  return `${who} shared a ${kind} with you: ${title}`;
}
