import type { TextureResolver, ThreeMmdModel } from '@yohawing/three-mmd-loader';
import { Texture, type Material, type Mesh } from 'three';
import { isStaticPng } from './staticPng';
import { releaseAll } from './cleanup';

type MapMaterial = Material & { map?: Texture | null };
type Variant = { texture: Texture; file: File; users: number; releaseTexture: () => void };
const modelTextures = new WeakMap<ThreeMmdModel, Set<Variant>>();

function rasterFormat(path: string) {
  const ext = /\.(png|jpe?g|webp|bmp)$/i.exec(path.trimEnd())?.[1].toLowerCase();
  return ext === 'jpg' ? 'jpeg' : ext;
}

async function isStaticRaster(file: File) {
  const format = rasterFormat(file.name);
  if (format === 'png') return isStaticPng(file);
  const bytes = new DataView(await file.slice(0, 21).arrayBuffer());
  if (format === 'jpeg') return bytes.byteLength >= 3 && bytes.getUint16(0) === 0xffd8 && bytes.getUint8(2) === 0xff;
  if (format === 'bmp') return bytes.byteLength >= 2 && bytes.getUint16(0) === 0x424d;
  if (format !== 'webp' || bytes.byteLength < 21 || bytes.getUint32(0) !== 0x52494646 ||
      bytes.getUint32(4, true) + 8 !== file.size || bytes.getUint32(8) !== 0x57454250) return false;
  const firstChunk = bytes.getUint32(12);
  const length = bytes.getUint32(16, true);
  if (firstChunk === 0x56503820 || firstChunk === 0x5650384c) return 20 + length + length%2 === file.size;
  return firstChunk === 0x56503858 && length === 10 && (bytes.getUint8(20) & 2) === 0; // Extended WebP without animation.
}

function textureSpecification(texture: Texture) {
  return JSON.stringify([
    texture.width, texture.height, texture.mapping, texture.channel, texture.flipY,
    texture.offset.x, texture.offset.y, texture.repeat.x, texture.repeat.y,
    texture.center.x, texture.center.y, texture.rotation, texture.matrixAutoUpdate,
    texture.matrixAutoUpdate ? null : texture.matrix.elements,
    texture.wrapS, texture.wrapT, texture.magFilter, texture.minFilter, texture.anisotropy,
    texture.generateMipmaps, texture.mipmapsAutoUpdate, texture.colorSpace,
    texture.format, texture.internalFormat, texture.type, texture.normalized,
    texture.premultiplyAlpha, texture.unpackAlignment, texture.userData.mmdTextureInfo?.samplingMode,
  ]);
}

export function roomBaseTextureFile(model: ThreeMmdModel, texture: Texture) {
  for (const variant of modelTextures.get(model) ?? []) if (variant.texture === texture) return variant.file;
}

/** Release after the actor's wardrobe, renderer binding and loader materials. */
export function releaseRoomBaseTextures(model: ThreeMmdModel) {
  const variants = modelTextures.get(model);
  if (!variants) return;
  modelTextures.delete(model);
  releaseAll('Failed to release shared MMD textures', Array.from(variants, variant => () => {
    if (--variant.users === 0) variant.releaseTexture();
  }));
}

/** A room's default-loader diffuse maps, alive only while a loaded model uses them. */
export function createRoomBaseTextures() {
  const byFile = new WeakMap<File, Map<string, Variant>>();
  return {
    forLoad(resolver: TextureResolver) {
      const files = new Map<string, File | undefined>();
      const tracked: TextureResolver = {
        async resolve(path, modelUrl) {
          const resolved = await resolver.resolve(path, modelUrl);
          const file = resolved instanceof File ? resolved : undefined;
          // If a reference resolved differently during this load, leave it alone.
          files.set(path, !files.has(path) || files.get(path) === file ? file : undefined);
          return resolved;
        },
      };

      return {
        resolver: tracked,
        async share(model: ThreeMmdModel, stale: () => boolean) {
          if (model.metadata?.format !== 'pmx' || typeof HTMLImageElement === 'undefined') return;
          const candidates = new Map<Texture, File>();
          for (const material of [model.mesh.material].flat() as MapMaterial[]) {
            const path: unknown = material.userData.mmdMaterial?.texturePath;
            const texture = material.map;
            if (typeof path !== 'string' || !texture || texture.constructor !== Texture ||
                texture.userData.mmdTextureOwnership !== 'loader' || texture.onUpdate ||
                texture.isRenderTargetTexture || texture.isArrayTexture || texture.isPMREMTexture ||
                texture.mipmaps.length || texture.updateRanges.length || !texture.source.dataReady) continue;
            const { image } = texture;
            if (!(image instanceof HTMLImageElement) || !image.complete || !image.width || !image.height) continue;
            const file = files.get(path);
            const format = rasterFormat(path);
            // Keep loader-specific image adapters and unproven/animated rasters independent.
            if (file && format && rasterFormat(file.name) === format) candidates.set(texture, file);
          }
          files.clear();
          if (!candidates.size) return;
          const checks = new Map<File, Promise<boolean>>();
          const checked = await Promise.all([...candidates].map(async ([texture, file]) => {
            let check = checks.get(file);
            if (!check) {
              // A live variant proves the header. Otherwise retain the check only for this load.
              check = byFile.has(file) ? Promise.resolve(true) : isStaticRaster(file).catch(() => false);
              checks.set(file, check);
            }
            return await check ? { texture, file } : null;
          }));
          if (stale()) return;

          const variants = new Set<Variant>();
          const replacements = new Map<Texture, Texture>();
          for (const candidate of checked) {
            if (!candidate) continue;
            const { texture, file } = candidate;
            const spec = textureSpecification(texture);
            let bySpec = byFile.get(file);
            if (!bySpec) byFile.set(file, bySpec = new Map());
            const live = bySpec;
            let variant = live.get(spec);
            if (!variant) {
              texture.userData.mmdTextureOwnership = 'room'; // disposeMmdModel({textures:'owned'}) skips it.
              variant = { texture, file, users: 0, releaseTexture() {
                live.delete(spec);
                if (!live.size) byFile.delete(file);
                texture.dispose();
              } };
              live.set(spec, variant);
            } else {
              replacements.set(texture, variant.texture);
            }
            if (!variants.has(variant)) {
              variants.add(variant);
              variant.users++;
            }
          }
          if (variants.size) modelTextures.set(model, variants);
          if (!replacements.size) return;

          // Alpha classification is already finished. Only rebind base maps,
          // including prebuilt colour and shadow proxies, before either renderer sees them.
          model.root.traverse(object => {
            const mesh = object as Mesh;
            if (!mesh.isMesh) return;
            const materials = [...[mesh.material].flat(), mesh.customDepthMaterial, mesh.customDistanceMaterial];
            for (const material of materials as (MapMaterial | undefined)[]) {
              if (!material?.map) continue;
              const replacement = replacements.get(material.map);
              if (replacement) material.map = replacement;
            }
          });
          for (const texture of replacements.keys()) texture.dispose();
        },
      };
    },
  };
}
