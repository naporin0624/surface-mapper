const loads = (url: string): Promise<boolean> =>
  new Promise((resolve) => {
    const image = new Image();
    image.addEventListener('load', () => resolve(true));
    image.addEventListener('error', () => resolve(false));
    image.src = url;
  });

/** Loads the blob the way the stage does; createImageBitmap would refuse the SVG files an img can show. */
export const canShowImage = async (blob: Blob): Promise<boolean> => {
  const url = URL.createObjectURL(blob);
  try {
    return await loads(url);
  } finally {
    URL.revokeObjectURL(url);
  }
};
