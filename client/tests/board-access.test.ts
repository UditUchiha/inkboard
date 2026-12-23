import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Role } from "@inkboard/shared/api";
import { boardAccess } from "../src/features/board/lib/access.ts";

const access = (role: Role, options: { signedIn?: boolean; local?: boolean; student?: boolean } = {}) =>
  boardAccess({ role, signedIn: true, local: false, student: false, ...options });

describe("what a person may do on a board", () => {
  it("follows their role", () => {
    const rows = (["owner", "editor", "contributor", "suggester", "viewer"] as const).map((role) => {
      const { isMember, readOnly, suggesting, canImport, canAddImages } = access(role);
      return [role, isMember, readOnly, suggesting, canImport, canAddImages];
    });
    assert.deepEqual(rows, [
      ["owner", true, false, false, true, true],
      ["editor", true, false, false, true, true],
      ["contributor", false, false, false, true, true],
      ["suggester", false, false, true, false, false],
      ["viewer", false, true, false, false, false],
    ]);
  });

  it("keeps a classroom student from importing or adding pictures", () => {
    const { canImport, canAddImages, readOnly } = access("contributor", { student: true });
    assert.deepEqual({ canImport, canAddImages, readOnly }, { canImport: false, canAddImages: false, readOnly: false });
  });

  it("gives a guest's scratch board no comments or pictures, but board files", () => {
    const { canImport, canAddImages, canComment } = access("owner", { signedIn: false, local: true });
    assert.deepEqual(
      { canImport, canAddImages, canComment },
      { canImport: true, canAddImages: false, canComment: false },
    );
  });

  it("lets anyone signed in comment, viewers included", () => {
    assert.equal(access("viewer").canComment, true);
    assert.equal(access("contributor", { signedIn: false }).canComment, false);
  });
});
