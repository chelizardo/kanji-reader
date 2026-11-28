// Tadoku free-book levels by catalog number (file names like f0047p-ame-v4.pdf, w0013e-alibaba-v3.pdf).
// From tadoku.org/japanese/free-books/ on 2026-11-27 (141 books). s = Level Start.
// f0024 / f0026 (あいちゃん) are listed under both Start and 0 on the site; kept as Start.
const BY_LEVEL = {
  s: 'f0007 f0008 f0023 f0024 f0026 f0028 f0032 f0036 f0047 f0048 f0050 f0052 f0056 f0071 f0079 f0080 f0094 f0120 w0012',
  0: 'f0009 f0019 f0020 f0021 f0029 f0030 f0039 f0041 f0042 f0049 f0051 f0053 f0054 f0055 f0057 f0061 f0062 f0064 f0066 f0072 f0076 f0077 f0082 f0087 f0088 f0097 f0098 f0105 f0112 w0001 w0002 w0006 w0007 w0010 w0016',
  1: 'f0010 f0011 f0018 f0031 f0063 f0065 f0067 f0078 f0081 f0083 f0084 f0086 f0089 f0090 f0100 f0101 f0103 f0109 f0114 f0115 f0116 f0121 w0003 w0020 w0057',
  2: 'f0001 f0002 f0003 f0022 f0033 f0034 f0035 f0043 f0045 f0058 f0092 f0104 f0106 f0107 f0110 f0122 w0017 w0018 w0019',
  3: 'f0004 f0005 f0012 f0013 f0014 f0015 f0037 f0038 f0040 f0044 f0046 f0059 f0068 f0069 f0070 f0073 f0074 f0075 f0085 f0091 f0095 f0096 f0108 f0118 f0119 f0123 w0008 w0009',
  4: 'f0006 f0016 f0017 f0060 f0093 f0099 f0102 f0111 f0117 w0011 w0013',
  5: 'f0113 w0004 w0014 w0015',
};
const TABLE = {};
for (const [lv, codes] of Object.entries(BY_LEVEL)) for (const c of codes.split(' ')) TABLE[c] = lv;
// 's' | '0'..'5' | null
export function tadokuLevel(name) {
  const m = name.match(/(?:^|[^a-z0-9])([fw]\d{4})[a-z]?(?:[-_ .]|$)/i);
  return m ? TABLE[m[1].toLowerCase()] ?? null : null;
}
