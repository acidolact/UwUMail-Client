//! The one-time code: shown on the old device, typed in on the new one.

use zeroize::Zeroizing;

use super::TransferError;

/// Crockford's base32: no I, L, O or U, so nothing looks like something else.
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/// Random characters of 5 bits each: 75 bits.
const RANDOM_SYMBOLS: usize = 15;
/// With the check character at the end.
const SYMBOLS: usize = RANDOM_SYMBOLS + 1;
/// Longest input that is looked at, spaces and dashes included.
const MAX_INPUT_CHARS: usize = 64;

/// A one-time code of 16 characters, the last one a check character. It finds every single wrong
/// character and every two swapped characters before the slow key derivation runs.
pub struct TransferCode(Zeroizing<String>);

impl TransferCode {
    /// A new random code.
    pub fn generate() -> Result<Self, TransferError> {
        let mut random = Zeroizing::new([0u8; RANDOM_SYMBOLS]);
        getrandom::fill(random.as_mut_slice()).map_err(|_| TransferError::Unavailable)?;
        let mut values = Zeroizing::new([0u8; SYMBOLS]);
        for (value, byte) in values.iter_mut().zip(random.iter()) {
            // 32 divides 256, so every character is equally likely.
            *value = byte & 31;
        }
        values[RANDOM_SYMBOLS] = times_x(checksum(&values[..RANDOM_SYMBOLS]));
        let text = values.iter().map(|&value| char::from(ALPHABET[usize::from(value)])).collect();
        Ok(Self(Zeroizing::new(text)))
    }

    /// Reads a typed code: any case, with or without spaces and dashes; O counts as 0, I and L as 1.
    pub fn parse(input: &str) -> Result<Self, TransferError> {
        let mut text = Zeroizing::new(String::with_capacity(SYMBOLS));
        let mut values = Zeroizing::new(Vec::with_capacity(SYMBOLS));
        for (position, typed) in input.chars().enumerate() {
            if position >= MAX_INPUT_CHARS {
                return Err(TransferError::MistypedCode);
            }
            if typed.is_whitespace() || matches!(typed, '-' | '\u{2010}'..='\u{2015}') {
                continue;
            }
            let symbol = match typed.to_ascii_uppercase() {
                'O' => '0',
                'I' | 'L' => '1',
                other => other,
            };
            let value = ALPHABET.iter().position(|&known| char::from(known) == symbol);
            let Some(value) = value.filter(|_| values.len() < SYMBOLS) else {
                return Err(TransferError::MistypedCode);
            };
            text.push(symbol);
            values.push(value as u8);
        }
        if values.len() != SYMBOLS || checksum(&values) != 0 {
            return Err(TransferError::MistypedCode);
        }
        Ok(Self(text))
    }

    /// The code as it is shown: `XXXX-XXXX-XXXX-XXXX`.
    pub fn display(&self) -> String {
        let groups: Vec<&str> = (0..SYMBOLS).step_by(4).map(|start| &self.0[start..start + 4]).collect();
        groups.join("-")
    }

    /// What the key is derived from.
    pub(super) fn secret(&self) -> &[u8] {
        self.0.as_bytes()
    }
}

impl std::fmt::Debug for TransferCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("TransferCode(***)")
    }
}

/// Multiplication by x in GF(32) with the polynomial x^5 + x^2 + 1.
fn times_x(value: u8) -> u8 {
    let shifted = value << 1;
    if shifted & 0x20 == 0 { shifted } else { shifted ^ 0x25 }
}

/// The values as a polynomial in x over GF(32), highest power first. Every position has its own
/// power of x (x has order 31), so one changed or two swapped values change the result. This only
/// catches typos; it protects nothing.
fn checksum(values: &[u8]) -> u8 {
    values.iter().fold(0, |sum, &value| times_x(sum) ^ value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn symbols(code: &TransferCode) -> Vec<u8> {
        code.secret().to_vec()
    }

    #[test]
    fn a_new_code_reads_back_as_shown() {
        for _ in 0..200 {
            let code = TransferCode::generate().unwrap();
            let shown = code.display();
            assert_eq!(shown.len(), 19);
            assert_eq!(shown.split('-').map(str::len).collect::<Vec<_>>(), [4, 4, 4, 4]);
            assert!(shown.bytes().all(|b| b == b'-' || ALPHABET.contains(&b)), "{shown}");
            assert_eq!(symbols(&TransferCode::parse(&shown).unwrap()), symbols(&code));
        }
        assert_ne!(symbols(&TransferCode::generate().unwrap()), symbols(&TransferCode::generate().unwrap()));
    }

    #[test]
    fn typing_is_forgiving() {
        let code = TransferCode::parse("01ABCDEFGHJKMNPZ").unwrap();
        assert_eq!(code.display(), "01AB-CDEF-GHJK-MNPZ");
        for typed in [
            "01abcdefghjkmnpz",
            " 01AB CDEF GHJK MNPZ\n",
            "OI-AB-CDEF-GHJK-MNPZ",
            "ol abcd efgh jkmn pz",
            "01AB\u{2013}CDEF\u{2014}GHJK\u{2010}MNPZ",
        ] {
            assert_eq!(symbols(&TransferCode::parse(typed).unwrap()), symbols(&code), "{typed}");
        }
    }

    #[test]
    fn every_wrong_character_and_every_swap_is_noticed() {
        let good = symbols(&TransferCode::parse("0123456789ABCDE4").unwrap());
        for position in 0..SYMBOLS {
            for &symbol in ALPHABET.iter().filter(|&&symbol| symbol != good[position]) {
                let mut wrong = good.clone();
                wrong[position] = symbol;
                let typed = String::from_utf8(wrong).unwrap();
                assert_eq!(TransferCode::parse(&typed).unwrap_err(), TransferError::MistypedCode, "{typed}");
            }
            for other in position + 1..SYMBOLS {
                let mut swapped = good.clone();
                swapped.swap(position, other);
                if swapped != good {
                    let typed = String::from_utf8(swapped).unwrap();
                    assert_eq!(TransferCode::parse(&typed).unwrap_err(), TransferError::MistypedCode, "{typed}");
                }
            }
        }
    }

    #[test]
    fn other_input_is_refused() {
        let long = "0".repeat(10_000);
        let padded = format!("{}0123456789ABCDE4", " ".repeat(100));
        for typed in ["", "0123", "0123456789ABCDE", "0123456789ABCDE40", "U123456789ABCDE7", "ä123456789ABCDE7"] {
            assert_eq!(TransferCode::parse(typed).unwrap_err(), TransferError::MistypedCode, "{typed}");
        }
        assert!(TransferCode::parse(&long).is_err());
        assert!(TransferCode::parse(&padded).is_err());
    }

    #[test]
    fn debug_output_never_contains_the_code() {
        let code = TransferCode::parse("0123456789ABCDE4").unwrap();
        assert_eq!(format!("{code:?}"), "TransferCode(***)");
    }
}
