// The peoples a hero can belong to. Each has clothes of its own, cut for men and for women by
// tools/blender/period.py: chiton and peplos, tunica and stola, cote and kirtle. `clothes` lists the
// layers, of which `tunic` is that outer one.

export const RACES = {
  greek: {
    title: 'Greek',
    story: 'From islands and olive groves, where every town has a harbour and a theatre.',
    clothes: ['tunic'],
    names: {
      male: ['Nikias', 'Leandros', 'Theron', 'Kallias', 'Alexios'],
      female: ['Kallista', 'Phoebe', 'Ianthe', 'Xanthe', 'Melitta'],
    },
  },
  roman: {
    title: 'Roman',
    story: 'From the city on seven hills. Wherever its people settle, a straight road follows.',
    clothes: ['tunic', 'belt'],
    names: {
      male: ['Marcus', 'Lucius', 'Gaius', 'Titus', 'Quintus'],
      female: ['Livia', 'Aurelia', 'Claudia', 'Flavia', 'Valeria'],
    },
  },
  english: {
    title: 'English',
    story: 'From green hills and market towns, where the longbow hangs beside the plough.',
    clothes: ['hose', 'tunic', 'belt', 'boots'],
    names: {
      male: ['Edmund', 'Walter', 'Hugh', 'Godwin', 'Thomas'],
      female: ['Matilda', 'Alice', 'Edith', 'Joan', 'Cecily'],
    },
  },
}
