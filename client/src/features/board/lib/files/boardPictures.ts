import type { Element as BoardElement } from "@inkboard/shared/types";
import type { AppSocket } from "../../../../providers/SocketProvider";
import { BoardFileError, dataUrlToBlob } from "./boardFile";
import { ImageError, prepareImage, primeImage, uploadImage } from "./images";

// Uploads the pictures again, so they belong to this board; elements whose picture couldn't be are left out.
export async function uploadPictures(
  elements: BoardElement[],
  pictures: ReadonlyMap<string, string>,
  socket: AppSocket | null,
  boardId: string,
): Promise<{ kept: BoardElement[]; failures: string[] }> {
  const uploaded = new Map<string, string>();
  const failures: string[] = [];
  const wanted = new Set(elements.filter((element) => element.type === "image").map((element) => element.imageId));
  for (const oldId of wanted) {
    const url = pictures.get(oldId);
    if (!url) continue;
    try {
      const blob = dataUrlToBlob(url);
      const picked = await prepareImage(new File([blob], "picture", { type: blob.type }));
      const id = await uploadImage(socket, boardId, picked);
      primeImage(id, picked.blob);
      if (picked.small) primeImage(id, picked.small, { small: true });
      uploaded.set(oldId, id);
    } catch (error) {
      failures.push(
        error instanceof ImageError || error instanceof BoardFileError
          ? error.message
          : "The picture couldn't be uploaded.",
      );
    }
  }
  const kept = elements.flatMap((element): BoardElement[] => {
    if (element.type !== "image") return [element];
    const imageId = uploaded.get(element.imageId);
    return imageId ? [{ ...element, imageId }] : [];
  });
  return { kept, failures };
}
