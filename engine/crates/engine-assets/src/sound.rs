//! Sons WAV et Ogg Vorbis, décodés en échantillons `f32` (entre −1 et 1), canaux entrelacés.
//! Ici, on le prépare ; depuis 14j, la page le fait entendre avec Web Audio (`packages/engine/src/audio.ts`).

use std::io::Cursor;

use crate::{AssetError, Limits};

/// Un son décodé.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct SoundData {
    pub sample_rate: u32,
    pub channels: u16,
    /// Échantillons entrelacés (gauche, droite, gauche…).
    pub samples: Vec<f32>,
}

impl SoundData {
    pub fn bytes(&self) -> u64 {
        self.samples.len() as u64 * 4
    }

    /// Durée en secondes.
    pub fn seconds(&self) -> f64 {
        let frames = self.samples.len() as f64 / self.channels.max(1) as f64;
        frames / self.sample_rate.max(1) as f64
    }
}

/// Échantillons décodés à chaque pas.
const SAMPLES_PER_STEP: usize = 1 << 16;
const MAX_CHANNELS: u16 = 8;

fn check_spec(sample_rate: u32, channels: u16) -> Result<(), AssetError> {
    if !(8_000..=192_000).contains(&sample_rate) {
        return Err(AssetError::Unsupported(format!(
            "fréquence de {sample_rate} Hz (de 8 000 à 192 000 Hz)"
        )));
    }
    if channels == 0 || channels > MAX_CHANNELS {
        return Err(AssetError::Unsupported(format!(
            "{channels} canaux (de 1 à {MAX_CHANNELS})"
        )));
    }
    Ok(())
}

fn max_samples(sample_rate: u32, channels: u16, limits: &Limits) -> usize {
    (limits.max_sound_seconds * sample_rate as f64) as usize * channels as usize
}

fn too_long(samples: usize, sample_rate: u32, channels: u16, limits: &Limits) -> AssetError {
    AssetError::SoundTooLong {
        seconds: samples as f64 / channels as f64 / sample_rate as f64,
        limit: limits.max_sound_seconds,
    }
}

enum Decoder {
    Wav {
        reader: hound::WavReader<Cursor<Vec<u8>>>,
        float: bool,
        scale: f32,
        total: usize,
    },
    Ogg(Box<lewton::inside_ogg::OggStreamReader<Cursor<Vec<u8>>>>),
}

/// Le décodage d'un son en cours.
pub(crate) struct SoundJob {
    decoder: Decoder,
    sound: SoundData,
    max: usize,
    limits: Limits,
}

impl SoundJob {
    pub(crate) fn wav(bytes: Vec<u8>, limits: Limits) -> Result<Self, AssetError> {
        let size = bytes.len();
        let reader = hound::WavReader::new(Cursor::new(bytes)).map_err(wav_error)?;
        let spec = reader.spec();
        check_spec(spec.sample_rate, spec.channels)?;
        let float = spec.sample_format == hound::SampleFormat::Float;
        if float && spec.bits_per_sample != 32 {
            return Err(AssetError::Unsupported(
                "WAV à virgule autre que 32 bits".into(),
            ));
        }
        if !float && !(8..=32).contains(&spec.bits_per_sample) {
            return Err(AssetError::Unsupported("WAV de cette précision".into()));
        }
        let total = reader.len() as usize;
        let max = max_samples(spec.sample_rate, spec.channels, &limits);
        if total > max {
            return Err(too_long(total, spec.sample_rate, spec.channels, &limits));
        }
        let mut samples = Vec::new();
        // L'en-tête peut mentir : on ne réserve jamais plus que ce que le fichier peut contenir.
        samples.reserve_exact(total.min(size));
        Ok(Self {
            decoder: Decoder::Wav {
                reader,
                float,
                scale: 1.0 / (1u64 << (spec.bits_per_sample - 1)) as f32,
                total,
            },
            sound: SoundData {
                sample_rate: spec.sample_rate,
                channels: spec.channels,
                samples,
            },
            max,
            limits,
        })
    }

    pub(crate) fn ogg(bytes: Vec<u8>, limits: Limits) -> Result<Self, AssetError> {
        let reader =
            lewton::inside_ogg::OggStreamReader::new(Cursor::new(bytes)).map_err(ogg_error)?;
        let rate = reader.ident_hdr.audio_sample_rate;
        let channels = reader.ident_hdr.audio_channels as u16;
        check_spec(rate, channels)?;
        Ok(Self {
            decoder: Decoder::Ogg(Box::new(reader)),
            sound: SoundData {
                sample_rate: rate,
                channels,
                samples: Vec::new(),
            },
            max: max_samples(rate, channels, &limits),
            limits,
        })
    }

    pub(crate) fn progress(&self) -> f32 {
        match &self.decoder {
            Decoder::Wav { total, .. } => self.sound.samples.len() as f32 / (*total).max(1) as f32,
            // La durée d'un Ogg n'est connue qu'à la fin.
            Decoder::Ogg(_) => 0.5,
        }
    }

    /// Décode un morceau ; rend le son quand il est complet.
    pub(crate) fn step(&mut self) -> Result<Option<SoundData>, AssetError> {
        let samples = &mut self.sound.samples;
        let finished = match &mut self.decoder {
            Decoder::Wav {
                reader,
                float,
                scale,
                total,
            } => {
                let want = SAMPLES_PER_STEP.min(*total - samples.len());
                if *float {
                    for s in reader.samples::<f32>().take(want) {
                        let s = s.map_err(wav_error)?;
                        samples.push(if s.is_finite() {
                            s.clamp(-1.0, 1.0)
                        } else {
                            0.0
                        });
                    }
                } else {
                    for s in reader.samples::<i32>().take(want) {
                        samples.push(s.map_err(wav_error)? as f32 * *scale);
                    }
                }
                samples.len() >= *total
            }
            Decoder::Ogg(reader) => {
                let start = samples.len();
                let mut done = false;
                while samples.len() - start < SAMPLES_PER_STEP {
                    match reader.read_dec_packet_itl().map_err(ogg_error)? {
                        Some(packet) => {
                            samples.extend(packet.iter().map(|&s| s as f32 / 32768.0));
                        }
                        None => {
                            done = true;
                            break;
                        }
                    }
                    if samples.len() > self.max {
                        let (rate, ch) = (self.sound.sample_rate, self.sound.channels);
                        return Err(too_long(samples.len(), rate, ch, &self.limits));
                    }
                }
                done
            }
        };
        if !finished {
            return Ok(None);
        }
        if self.sound.samples.is_empty() {
            return Err(AssetError::corrupt("son vide"));
        }
        Ok(Some(std::mem::take(&mut self.sound)))
    }
}

fn wav_error(error: hound::Error) -> AssetError {
    match error {
        hound::Error::Unsupported => AssetError::Unsupported("ce type de WAV".into()),
        other => AssetError::corrupt(format!("WAV : {other}")),
    }
}

fn ogg_error(error: lewton::VorbisError) -> AssetError {
    AssetError::corrupt(
        format!("Ogg : {error}")
            .chars()
            .take(160)
            .collect::<String>(),
    )
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn wav(rate: u32, channels: u16, frames: usize) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        let spec = hound::WavSpec {
            channels,
            sample_rate: rate,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut writer = hound::WavWriter::new(&mut out, spec).unwrap();
        for i in 0..frames * channels as usize {
            writer.write_sample(((i % 200) as i16 - 100) * 300).unwrap();
        }
        writer.finalize().unwrap();
        out.into_inner()
    }

    fn run(mut job: SoundJob) -> Result<(SoundData, usize), AssetError> {
        let mut steps = 0;
        loop {
            steps += 1;
            if let Some(sound) = job.step()? {
                return Ok((sound, steps));
            }
        }
    }

    #[test]
    fn wav_is_decoded_in_chunks() {
        let job = SoundJob::wav(wav(44_100, 2, 50_000), Limits::default()).unwrap();
        let (sound, steps) = run(job).unwrap();
        assert_eq!((sound.sample_rate, sound.channels), (44_100, 2));
        assert_eq!(sound.samples.len(), 100_000);
        assert!(steps >= 2, "100 000 échantillons : au moins deux pas");
        assert!((sound.samples[0] - (-30_000.0 / 32_768.0)).abs() < 1e-6);
        assert!(sound.samples.iter().all(|s| (-1.0..=1.0).contains(s)));
        assert!((sound.seconds() - 50_000.0 / 44_100.0).abs() < 1e-9);
    }

    #[test]
    fn long_or_strange_sounds_are_refused() {
        let limits = Limits {
            max_sound_seconds: 1.0,
            ..Limits::default()
        };
        let error = SoundJob::wav(wav(8_000, 1, 8_001), limits).err().unwrap();
        assert_eq!(error.code(), "sound-too-long");
        assert!(SoundJob::wav(wav(8_000, 1, 8_000), limits).is_ok());

        let error = SoundJob::wav(wav(4_000, 1, 10), Limits::default())
            .err()
            .unwrap();
        assert_eq!(error.code(), "unsupported");

        // Un en-tête qui annonce des heures de son dans un tout petit fichier.
        let mut liar = wav(8_000, 1, 10);
        let n = liar.len();
        liar[n - 24..n - 20].copy_from_slice(&u32::MAX.to_le_bytes());
        let len_pos = liar.windows(4).position(|w| w == b"data").unwrap() + 4;
        liar[len_pos..len_pos + 4].copy_from_slice(&0x7FFF_FFF0u32.to_le_bytes());
        let result = SoundJob::wav(liar, Limits::default()).and_then(run);
        assert!(result.is_err());

        assert_eq!(
            SoundJob::wav(b"RIFF\0\0\0\0WAVEjunk".to_vec(), Limits::default())
                .err()
                .unwrap()
                .code(),
            "corrupt"
        );
        assert!(SoundJob::ogg(b"OggS\0\x02garbage".to_vec(), Limits::default()).is_err());
    }
}
