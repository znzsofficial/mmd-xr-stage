export const stockingStyles = {
  sheer: { name: ['薄黑', 'Sheer black'], color: 0x352d3d, specular: 0x534552, shininess: 29 },
  charcoal: { name: ['炭灰厚款', 'Charcoal'], color: 0x484952, specular: 0x38343f, shininess: 16 },
  ivory: { name: ['象牙罗纹', 'Ivory rib'], color: 0xeadbc4, specular: 0x5d544b, shininess: 22 },
  mesh: { name: ['细网薄纱', 'Fine mesh'], color: 0x292533, specular: 0x4b404b, shininess: 23 },
} as const;

export type StockingStyle = keyof typeof stockingStyles;
export const defaultStockingStyle: StockingStyle = 'sheer';
