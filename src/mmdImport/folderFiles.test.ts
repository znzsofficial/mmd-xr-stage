import { expect, it } from "vitest";
import { collectFilesFromDataTransfer, relativePath } from "./folderFiles";

it("captures later directory entries and loose Files before the drop data becomes protected", async () => {
  let protectedData = false;
  function folder(name: string) {
    const child = {
      isFile: true, fullPath: `/${name}/face.png`,
      file: (read: (file: File) => void) => read(new File([name], "face.png")),
    };
    let read = false;
    return {
      isDirectory: true,
      createReader: () => ({
        readEntries: (done: (entries: (typeof child)[]) => void) => {
          done(read ? [] : [child]);
          read = true;
        },
      }),
    };
  }
  const loose = new File(["motion"], "dance.vmd");
  const dataTransfer = {
    items: [folder("first"), folder("second"), null].map(entry => ({
      webkitGetAsEntry: () => protectedData ? null : entry,
      getAsFile: () => protectedData || entry ? null : loose,
    })),
    get files() { return protectedData ? [] : [loose]; },
  } as unknown as DataTransfer;

  const collected = collectFilesFromDataTransfer(dataTransfer);
  protectedData = true;
  const files = await collected;
  expect(files.map(relativePath)).toEqual(["first/face.png", "second/face.png", "dance.vmd"]);
  expect(files[2]).toBe(loose);
});
