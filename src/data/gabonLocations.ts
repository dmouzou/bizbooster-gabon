import { GabonProvince } from '../types';

export const GABON_PROVINCES: GabonProvince[] = [
  {
    name: 'Estuaire',
    code: 'G1',
    capital: 'Libreville',
    cities: [
      {
        name: 'Libreville',
        neighborhoods: [
          'Akébé',
          'Alibandeng',
          'Angondjé',
          'Batterie 4',
          'Bas de Gué-Gué',
          'Charbonnages',
          'Glass',
          'Haut de Gué-Gué',
          'La Sablière',
          'Lalala',
          'Louis',
          'Mont-Bouët',
          'Nkembo',
          'Nzeng-Ayong',
          'Okala',
          'Plaine Niger',
          'PK 5 à PK 12',
          'Rio',
          'Sotega',
          'Toulon'
        ]
      },
      {
        name: 'Owendo',
        neighborhoods: [
          'Alénakiri',
          'Barracuda',
          'Cité OCTRA',
          'Port d\'Owendo',
          'SNI Owendo',
          'Pont Nomba',
          'Akournam'
        ]
      },
      {
        name: 'Akanda',
        neighborhoods: [
          'Angondjé Château',
          'Avorbam',
          'Cap Estérias',
          'Cap Santa Clara',
          'Delta Postal',
          'Sherko',
          'Cité Alhambra'
        ]
      },
      {
        name: 'Ntoum',
        neighborhoods: [
          'Centre-Ville Ntoum',
          'Essassa',
          'Meyang',
          'Bikelé',
          'Nkok (ZERP)'
        ]
      },
      {
        name: 'Kango',
        neighborhoods: ['Kango Centre', 'Bokoué', 'Andem']
      },
      {
        name: 'Cocobeach',
        neighborhoods: ['Centre Administratif', 'Plage', 'Frontière Corisco']
      }
    ]
  },
  {
    name: 'Haut-Ogooué',
    code: 'G2',
    capital: 'Franceville',
    cities: [
      {
        name: 'Franceville',
        neighborhoods: [
          'Poto-Poto',
          'Ondimba',
          'Mangoungou',
          'Mamékou',
          'Yéné',
          'Plateau',
          'Sable',
          'Manianga'
        ]
      },
      {
        name: 'Moanda',
        neighborhoods: [
          'Montagne Sainte',
          'Commercial',
          'Léyou',
          'Rio',
          'Alliance',
          'Fumier'
        ]
      },
      {
        name: 'Mounana',
        neighborhoods: ['Centre-Ville', 'Cité Cadres', 'Ancien Village']
      },
      {
        name: 'Bongoville',
        neighborhoods: ['Centre', 'Lékoni', 'Plateau']
      },
      {
        name: 'Lékoni',
        neighborhoods: ['Centre Urbain', 'Canyon Blanc']
      }
    ]
  },
  {
    name: 'Moyen-Ogooué',
    code: 'G3',
    capital: 'Lambaréné',
    cities: [
      {
        name: 'Lambaréné',
        neighborhoods: [
          'Adouma',
          'Isaac',
          'Atongowanga',
          'Grand Village',
          'Schweitzer',
          'Moussamoukougou',
          'Lalala Lambaréné'
        ]
      },
      {
        name: 'Ndjolé',
        neighborhoods: ['Gare ferroviaire', 'Centre Commercial', 'Bifoun']
      }
    ]
  },
  {
    name: 'Ngounié',
    code: 'G4',
    capital: 'Mouila',
    cities: [
      {
        name: 'Mouila',
        neighborhoods: [
          'Dihibou',
          'Moungali',
          'Val-Marie',
          'Bavanga',
          'Dikoka',
          'Mission Protestante'
        ]
      },
      {
        name: 'Ndendé',
        neighborhoods: ['Centre-ville', 'Carrefour Congo', 'Lébamba route']
      },
      {
        name: 'Fougamou',
        neighborhoods: ['Chutes de l\'Impératrice', 'Centre', 'Bambomo']
      },
      {
        name: 'Lébamba',
        neighborhoods: ['Bongolo (Hôpital)', 'Centre Urbain']
      },
      {
        name: 'Mimongo',
        neighborhoods: ['Centre Administratif', 'Village']
      }
    ]
  },
  {
    name: 'Nyanga',
    code: 'G5',
    capital: 'Tchibanga',
    cities: [
      {
        name: 'Tchibanga',
        neighborhoods: [
          'Centre-ville Tchibanga',
          'Ibanga',
          'Mavoundi',
          'Bakala',
          'Centre Commercial'
        ]
      },
      {
        name: 'Mayumba',
        neighborhoods: ['Front de mer', 'Port de pêche', 'Quartier Administratif']
      },
      {
        name: 'Moabi',
        neighborhoods: ['Centre', 'Koulamoutou route']
      }
    ]
  },
  {
    name: 'Ogooué-Ivindo',
    code: 'G6',
    capital: 'Makokou',
    cities: [
      {
        name: 'Makokou',
        neighborhoods: [
          'Epassendjé',
          'Mbolo',
          'Grand Village Makokou',
          'Quartier Résidentiel',
          'Chutes Kongou route'
        ]
      },
      {
        name: 'Booué',
        neighborhoods: ['Gare Transgabonais', 'Centre Urbain', 'Lalara axe']
      },
      {
        name: 'Mékambo',
        neighborhoods: ['Centre-ville', 'Quartier Mission']
      },
      {
        name: 'Ovan',
        neighborhoods: ['Centre', 'Route Makokou']
      }
    ]
  },
  {
    name: 'Ogooué-Lolo',
    code: 'G7',
    capital: 'Koula-Moutou',
    cities: [
      {
        name: 'Koula-Moutou',
        neighborhoods: [
          'Mayang',
          'Mikoumou',
          'Boungou',
          'Bambomo',
          'Aéroport'
        ]
      },
      {
        name: 'Lastoursville',
        neighborhoods: ['Gare ferroviaire', 'Grottes de Lastour', 'Centre']
      },
      {
        name: 'Pana',
        neighborhoods: ['Centre Administratif', 'Plateau']
      },
      {
        name: 'Iboundji',
        neighborhoods: ['Mont Iboundji', 'Centre']
      }
    ]
  },
  {
    name: 'Ogooué-Maritime',
    code: 'G8',
    capital: 'Port-Gentil',
    cities: [
      {
        name: 'Port-Gentil',
        neighborhoods: [
          'Balise',
          'Chic (Quartier Chic)',
          'Grand Village',
          'Matanda',
          'Salsa',
          'Ntchengué',
          'Cap Lopez',
          'Tobias',
          'Mosquée',
          'Mini-Prix',
          'Boulangerie Centrale'
        ]
      },
      {
        name: 'Gamba',
        neighborhoods: ['Plaine', 'Site Shell', 'Yenzi', 'Aéroport']
      },
      {
        name: 'Omboué',
        neighborhoods: ['Lagune Fernan Vaz', 'Centre Administratif']
      }
    ]
  },
  {
    name: 'Woleu-Ntem',
    code: 'G9',
    capital: 'Oyem',
    cities: [
      {
        name: 'Oyem',
        neighborhoods: [
          'Akoakam',
          'Mont-Miyé',
          'Angone',
          'Nkodjeign',
          'Adjougou',
          'Ngouéma',
          'Toung'
        ]
      },
      {
        name: 'Bitam',
        neighborhoods: ['Frontière Cameroun', 'Centre-ville', 'Stade Gaston Peyrille']
      },
      {
        name: 'Mitzic',
        neighborhoods: ['Centre Forestier', 'Carrefour', 'Mission']
      },
      {
        name: 'Minvoul',
        neighborhoods: ['Centre', 'Frontière Guinée']
      },
      {
        name: 'Médouneu',
        neighborhoods: ['Monts de Cristal', 'Centre Urbain']
      }
    ]
  }
];
