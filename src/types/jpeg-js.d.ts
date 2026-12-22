declare module 'jpeg-js' {
  export interface RawImageData<T> {
    data: T;
    width: number;
    height: number;
  }
  export interface DecodeOptions {
    useTArray?: boolean;
    colorTransform?: boolean;
    formatAsRGBA?: boolean;
    tolerantDecoding?: boolean;
    maxResolutionInMP?: number;
    maxMemoryUsageInMB?: number;
  }
  export function decode(
    jpegData: Buffer | Uint8Array | ArrayBuffer,
    opts?: DecodeOptions
  ): RawImageData<Uint8Array>;
}
