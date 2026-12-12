import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

const MAX_SIDE = 1400;

/**
 * The invoice photo as kept with its expenses, when the user asks: downscaled JPEG as a
 * data URI (a few hundred KB), stored in the database and in backups like the rest.
 */
export async function invoiceImage(uri: string, width: number, height: number): Promise<string> {
  const context = ImageManipulator.manipulate(uri);
  if (Math.max(width, height) > MAX_SIDE) context.resize(width >= height ? { width: MAX_SIDE } : { height: MAX_SIDE });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ base64: true, compress: 0.6, format: SaveFormat.JPEG });
  return `data:image/jpeg;base64,${saved.base64}`;
}
