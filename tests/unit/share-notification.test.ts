import { describe, it, expect } from "vitest";
import { formatShareNotification } from "@/lib/share-notification";

describe("formatShareNotification", () => {
  it("formats a link share exactly per spec", () => {
    expect(
      formatShareNotification({
        sender_name: "Ana",
        item_type: "link",
        payload: { title: "The Bitter Lesson" },
      })
    ).toBe("Ana shared a link with you: The Bitter Lesson");
  });

  it("formats a snippet share exactly per spec", () => {
    expect(
      formatShareNotification({
        sender_name: "Bob",
        item_type: "snippet",
        payload: { title: "On Writing Well" },
      })
    ).toBe("Bob shared a snippet with you: On Writing Well");
  });

  it("uses only the first name token of a multi-word name", () => {
    expect(
      formatShareNotification({
        sender_name: "Ana Silva",
        item_type: "link",
        payload: { title: "X" },
      })
    ).toBe("Ana shared a link with you: X");
  });

  it("falls back to 'Someone' when the sender name is missing", () => {
    expect(
      formatShareNotification({
        sender_name: null,
        item_type: "snippet",
        payload: { title: "Untitled" },
      })
    ).toBe("Someone shared a snippet with you: Untitled");
  });

  it("tolerates a missing title", () => {
    expect(
      formatShareNotification({
        sender_name: "Ana",
        item_type: "link",
        payload: { title: null },
      })
    ).toBe("Ana shared a link with you: ");
  });
});

describe("list shares", () => {
  it("formats a list share verbatim", () => {
    expect(
      formatShareNotification({
        sender_name: "Ana Souza",
        item_type: "list",
        payload: { title: "Stoic mornings" },
      })
    ).toBe("Ana shared a list with you: Stoic mornings");
  });
});
