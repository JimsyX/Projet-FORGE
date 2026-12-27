//! Images PNG et JPEG, décodées en pixels RGBA (8 bits par canal, couleurs sRGB).
//!
//! Le PNG est lu **par tranches de lignes** pour ne jamais bloquer l'image animée ; une photo
//! JPEG trop grande est **réduite pendant le décodage** (½, ¼ ou ⅛), ce qui économise la mémoire
//! des téléphones.

use std::io::Cursor;

use zune_jpeg::zune_core::bytestream::ZCursor;
use zune_jpeg::zune_core::colorspace::ColorSpace;
use zune_jpeg::zune_core::options::DecoderOptions;
use zune_jpeg::{JpegDecoder, JpegScale};

use crate::{AssetError, Limits};

/// Une image décodée.
#[derive(Debug, Clone, PartialEq)]
pub struct ImageData {
    pub width: u32,
    pub height: u32,
    /// `width × height × 4` octets, ligne par ligne, de haut en bas.
    pub pixels: Vec<u8>,
}

impl ImageData {
    /// Mémoire occupée.
    pub fn bytes(&self) -> u64 {
        self.pixels.len() as u64
    }

    /// Un relief plat, d'un seul point.
    pub(crate) fn flat() -> Self {
        Self {
            width: 1,
            height: 1,
            pixels: vec![128, 128, 255, 255],
        }
    }
}

/// Lignes PNG décodées à chaque pas.
const PNG_ROWS_PER_STEP: u32 = 32;

/// Le décodage d'un PNG en cours.
pub(crate) struct PngJob {
    reader: png::Reader<Cursor<Vec<u8>>>,
    width: u32,
    height: u32,
    row: u32,
    pixels: Vec<u8>,
}

impl PngJob {
    pub(crate) fn start(bytes: Vec<u8>, limits: &Limits) -> Result<Self, AssetError> {
        let mut decoder = png::Decoder::new(Cursor::new(bytes));
        decoder.set_transformations(png::Transformations::normalize_to_color8());
        // Garde-fou interne du décodeur, en plus de nos propres vérifications.
        let side = limits.max_image_side as usize;
        decoder.set_limits(png::Limits {
            bytes: side.saturating_mul(side).saturating_mul(8),
        });
        let reader = decoder.read_info().map_err(png_error)?;
        let info = reader.info();
        let (width, height) = (info.width, info.height);
        check_side(width, height, limits)?;
        if reader.info().animation_control.is_some() {
            // Une image animée (APNG) : seule la première image est lue.
        }
        let mut job = Self {
            width,
            height,
            row: 0,
            pixels: Vec::new(),
            reader,
        };
        if job.reader.info().interlaced {
            // Image entrelacée : les lignes arrivent en plusieurs passes ; on la lit d'un coup
            // (les images entrelacées sont rares et petites).
            job.read_whole()?;
        } else {
            job.pixels.reserve_exact(rgba_len(width, height));
        }
        Ok(job)
    }

    fn read_whole(&mut self) -> Result<(), AssetError> {
        let size = self
            .reader
            .output_buffer_size()
            .ok_or_else(|| AssetError::corrupt("image PNG démesurée"))?;
        let mut buffer = vec![0; size];
        let frame = self.reader.next_frame(&mut buffer).map_err(png_error)?;
        let (color, _) = self.reader.output_color_type();
        let line = frame.line_size;
        self.pixels.reserve_exact(rgba_len(self.width, self.height));
        for y in 0..self.height as usize {
            let start = y * line;
            let row = buffer
                .get(start..start + line)
                .ok_or_else(|| AssetError::corrupt("image PNG incomplète"))?;
            push_rgba(&mut self.pixels, row, color, self.width)?;
        }
        self.row = self.height;
        Ok(())
    }

    /// Décode quelques lignes ; rend l'image quand elle est complète.
    pub(crate) fn step(&mut self) -> Result<Option<ImageData>, AssetError> {
        let end = (self.row + PNG_ROWS_PER_STEP).min(self.height);
        while self.row < end {
            let (color, _) = self.reader.output_color_type();
            let row = self
                .reader
                .next_row()
                .map_err(png_error)?
                .ok_or_else(|| AssetError::corrupt("image PNG incomplète"))?;
            push_rgba(&mut self.pixels, row.data(), color, self.width)?;
            self.row += 1;
        }
        if self.row < self.height {
            return Ok(None);
        }
        Ok(Some(ImageData {
            width: self.width,
            height: self.height,
            pixels: std::mem::take(&mut self.pixels),
        }))
    }

    pub(crate) fn progress(&self) -> f32 {
        self.row as f32 / self.height.max(1) as f32
    }
}

/// Décode un PNG d'un coup (images contenues dans un modèle).
pub(crate) fn decode_png(bytes: Vec<u8>, limits: &Limits) -> Result<ImageData, AssetError> {
    let mut job = PngJob::start(bytes, limits)?;
    loop {
        if let Some(image) = job.step()? {
            return Ok(image);
        }
    }
}

fn rgba_len(width: u32, height: u32) -> usize {
    width as usize * height as usize * 4
}

fn check_side(width: u32, height: u32, limits: &Limits) -> Result<(), AssetError> {
    if width == 0 || height == 0 {
        return Err(AssetError::corrupt("image vide"));
    }
    if width.max(height) > limits.max_image_side {
        return Err(AssetError::ImageTooLarge {
            width,
            height,
            limit: limits.max_image_side,
        });
    }
    Ok(())
}

/// Ajoute une ligne convertie en RGBA.
fn push_rgba(
    out: &mut Vec<u8>,
    row: &[u8],
    color: png::ColorType,
    width: u32,
) -> Result<(), AssetError> {
    let width = width as usize;
    let channels = match color {
        png::ColorType::Grayscale => 1,
        png::ColorType::GrayscaleAlpha => 2,
        png::ColorType::Rgb => 3,
        png::ColorType::Rgba => 4,
        // La palette est déjà développée par `normalize_to_color8`.
        png::ColorType::Indexed => return Err(AssetError::corrupt("palette PNG non développée")),
    };
    let row = row
        .get(..width * channels)
        .ok_or_else(|| AssetError::corrupt("ligne PNG trop courte"))?;
    match channels {
        1 => row
            .iter()
            .for_each(|&g| out.extend_from_slice(&[g, g, g, 255])),
        2 => row
            .as_chunks::<2>()
            .0
            .iter()
            .for_each(|p| out.extend_from_slice(&[p[0], p[0], p[0], p[1]])),
        3 => row
            .as_chunks::<3>()
            .0
            .iter()
            .for_each(|p| out.extend_from_slice(&[p[0], p[1], p[2], 255])),
        _ => out.extend_from_slice(row),
    }
    Ok(())
}

fn png_error(error: png::DecodingError) -> AssetError {
    match error {
        png::DecodingError::LimitsExceeded => AssetError::corrupt("image PNG démesurée"),
        png::DecodingError::Parameter(_) => AssetError::corrupt("image PNG incohérente"),
        other => AssetError::corrupt(format!("PNG : {other}")),
    }
}

/// Les réductions possibles au décodage JPEG, de la plus douce à la plus forte.
const JPEG_SCALES: [(JpegScale, u32); 3] = [
    (JpegScale::Half, 2),
    (JpegScale::Quarter, 4),
    (JpegScale::Eighth, 8),
];

/// Décode un JPEG en RGBA, réduit si sa taille dépasse la limite.
pub(crate) fn decode_jpeg(bytes: &[u8], limits: &Limits) -> Result<ImageData, AssetError> {
    // La lecture de l'en-tête accepte toute taille JPEG : c'est notre contrôle, juste après,
    // qui décide (avec un message clair) avant que la moindre image soit décodée.
    let options = DecoderOptions::default()
        .jpeg_set_out_colorspace(ColorSpace::RGBA)
        .set_max_width(usize::from(u16::MAX))
        .set_max_height(usize::from(u16::MAX));
    let mut decoder = JpegDecoder::new_with_options(ZCursor::new(bytes), options);
    decoder.decode_headers().map_err(jpeg_error)?;
    let (width, height) = decoder
        .dimensions()
        .ok_or_else(|| AssetError::corrupt("en-tête JPEG incomplet"))?;
    let (width, height) = (width as u32, height as u32);
    if width == 0 || height == 0 {
        return Err(AssetError::corrupt("image vide"));
    }
    let side = width.max(height);
    if side > limits.max_image_side {
        let scale = JPEG_SCALES
            .iter()
            .find(|(_, factor)| side.div_ceil(*factor) <= limits.max_image_side)
            .map(|(scale, _)| *scale)
            .ok_or(AssetError::ImageTooLarge {
                width,
                height,
                limit: limits.max_image_side,
            })?;
        let options = options.jpeg_set_scale(scale);
        decoder = JpegDecoder::new_with_options(ZCursor::new(bytes), options);
        decoder.decode_headers().map_err(jpeg_error)?;
    }
    let pixels = decoder.decode().map_err(jpeg_error)?;
    let (out_w, out_h) = decoder
        .output_dimensions()
        .ok_or_else(|| AssetError::corrupt("en-tête JPEG incomplet"))?;
    if decoder.output_colorspace() != Some(ColorSpace::RGBA) || pixels.len() != out_w * out_h * 4 {
        return Err(AssetError::corrupt("couleurs JPEG inattendues"));
    }
    Ok(ImageData {
        width: out_w as u32,
        height: out_h as u32,
        pixels,
    })
}

fn jpeg_error(error: zune_jpeg::errors::DecodeErrors) -> AssetError {
    AssetError::corrupt(
        format!("JPEG : {error:?}")
            .chars()
            .take(160)
            .collect::<String>(),
    )
}

/// Décode une image d'après son format.
pub(crate) fn decode(bytes: Vec<u8>, limits: &Limits) -> Result<ImageData, AssetError> {
    match crate::Format::detect("", &bytes) {
        Some(crate::Format::Png) => decode_png(bytes, limits),
        Some(crate::Format::Jpeg) => decode_jpeg(&bytes, limits),
        _ => Err(AssetError::Unsupported(
            "image d'un autre format que PNG ou JPEG".into(),
        )),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Un PNG de test (couleurs choisies, 8 bits).
    pub(crate) fn png(width: u32, height: u32, color: png::ColorType, interlaced: bool) -> Vec<u8> {
        let channels = match color {
            png::ColorType::Grayscale => 1,
            png::ColorType::GrayscaleAlpha => 2,
            png::ColorType::Rgb => 3,
            _ => 4,
        };
        let mut out = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut out, width, height);
            encoder.set_color(color);
            encoder.set_depth(png::BitDepth::Eight);
            if interlaced {
                // L'encodeur ne sait pas entrelacer : ce cas est couvert par un fichier fait main.
            }
            let mut writer = encoder.write_header().unwrap();
            let data: Vec<u8> = (0..width * height * channels)
                .map(|i| (i * 7 % 251) as u8)
                .collect();
            writer.write_image_data(&data).unwrap();
        }
        out
    }

    #[test]
    fn png_is_decoded_to_rgba_in_slices() {
        let limits = Limits::default();
        let bytes = png(5, 70, png::ColorType::Rgb, false);
        let mut job = PngJob::start(bytes, &limits).unwrap();
        assert!(job.step().unwrap().is_none(), "70 lignes : plusieurs pas");
        assert!(job.progress() > 0.0 && job.progress() < 1.0);
        let mut image = None;
        for _ in 0..10 {
            if let Some(done) = job.step().unwrap() {
                image = Some(done);
                break;
            }
        }
        let image = image.unwrap();
        assert_eq!((image.width, image.height), (5, 70));
        assert_eq!(image.pixels.len(), 5 * 70 * 4);
        // Le premier point : les trois premiers octets de couleur, opaque.
        assert_eq!(&image.pixels[..8], &[0, 7, 14, 255, 21, 28, 35, 255]);
    }

    #[test]
    fn grey_and_alpha_pngs_become_rgba() {
        let limits = Limits::default();
        let grey = decode_png(png(2, 1, png::ColorType::Grayscale, false), &limits).unwrap();
        assert_eq!(grey.pixels, [0, 0, 0, 255, 7, 7, 7, 255]);
        let ga = decode_png(png(1, 1, png::ColorType::GrayscaleAlpha, false), &limits).unwrap();
        assert_eq!(ga.pixels, [0, 0, 0, 7]);
        let rgba = decode_png(png(1, 1, png::ColorType::Rgba, false), &limits).unwrap();
        assert_eq!(rgba.pixels, [0, 7, 14, 21]);
    }

    #[test]
    fn oversized_and_broken_pngs_are_refused() {
        let limits = Limits {
            max_image_side: 64,
            ..Limits::default()
        };
        let error = PngJob::start(png(65, 2, png::ColorType::Rgb, false), &limits)
            .err()
            .unwrap();
        assert_eq!(error.code(), "image-too-large");

        // Un en-tête qui annonce une image géante, sans les données : refus avant toute réservation.
        let mut huge = png(1, 1, png::ColorType::Rgb, false);
        huge[16..20].copy_from_slice(&100_000u32.to_be_bytes());
        let error = PngJob::start(huge, &Limits::default()).err().unwrap();
        assert!(
            matches!(error.code(), "image-too-large" | "corrupt"),
            "{error}"
        );

        // Coupé en plein milieu.
        let mut cut = png(40, 40, png::ColorType::Rgb, false);
        cut.truncate(cut.len() / 2);
        let result = PngJob::start(cut, &Limits::default()).and_then(|mut job| {
            loop {
                if let Some(image) = job.step()? {
                    break Ok(image);
                }
            }
        });
        assert_eq!(result.unwrap_err().code(), "corrupt");

        assert!(decode_png(b"\x89PNG\r\n\x1a\nnimporte".to_vec(), &limits).is_err());
    }

    #[test]
    fn broken_jpegs_are_refused_without_panicking() {
        let limits = Limits::default();
        assert!(decode_jpeg(&[0xFF, 0xD8, 0xFF], &limits).is_err());
        assert!(decode_jpeg(&[0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 1, 2, 3], &limits).is_err());
        let mut noise = vec![0xFF, 0xD8, 0xFF, 0xDB];
        noise.extend((0..4000u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8));
        assert!(decode_jpeg(&noise, &limits).is_err());
    }
}
