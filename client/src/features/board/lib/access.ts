import type { Role } from "../../../lib/api";

interface AccessOptions {
  role: Role;
  signedIn: boolean;
  local: boolean;
  // In classroom mode, held to the frame they claimed.
  student: boolean;
}

// What this person may do on the board, worked out once for the whole editor.
export function boardAccess({ role, signedIn, local, student }: AccessOptions) {
  const readOnly = role === "viewer";
  // Suggesters draw too, but what they do is sent as suggestions (see suggesting.ts), so the board's own settings
  // aren't theirs.
  const suggesting = role === "suggester";
  // Nothing pasted, dropped or imported is suggested, or a student's.
  const canImport = !readOnly && !suggesting && !student;
  return {
    role,
    local,
    student,
    readOnly,
    suggesting,
    isMember: role === "owner" || role === "editor",
    // Comments are for signed-in people, viewers and suggesters included.
    canComment: signedIn && !local,
    canImport,
    // A guest's scratch board lives in the browser, with nowhere to keep files.
    canAddImages: canImport && !local,
  };
}

export type BoardAccess = ReturnType<typeof boardAccess>;
