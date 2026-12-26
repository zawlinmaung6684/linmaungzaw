import * as THREE from 'three';

// Single source of truth for all 6 portfolio sections
export const PORTFOLIO_SECTIONS = [
  {
    id: 'sar',
    code: '01',
    part: 'C-Band SAR Antenna',
    short: 'Research',
    hash: 'research',
    title: 'Research & Thesis',
    subtitle: 'I use satellite data and deep learning to ask a practical question: after a disaster, how quickly can we work out where help is needed most?',
    explodeVec: new THREE.Vector3(0, -1.65, 1.35),
    camOffset: new THREE.Vector3(3.6, -0.4, 5.2),
    blocks: [
      {
        heading: "MY BACHELOR'S THESIS",
        body: [
          "For my bachelor's thesis at the Czech University of Life Sciences, I studied building damage from the March 2025 earthquake across the Mandalay–Sagaing corridor in Myanmar. Mandalay is the city I grew up in, so this was never just an abstract modelling exercise for me. I wanted to know whether freely available Sentinel satellite imagery could help identify damaged buildings when ground inspections are delayed and access is difficult.",
          'I paired before-and-after Sentinel-2 optical imagery with Sentinel-1 radar imagery, OpenStreetMap building footprints and UNOSAT damage labels, then trained three U-Net models: optical only, radar only, and the two combined. Most importantly, I tested them on Sagaing, a place the models had not seen during training, because a model that only works where it was trained is not much use in a real emergency.',
          'The answer was less neat than I expected. The optical model flagged almost every building, confused by dry-season dust and the limits of 10-metre imagery. Combining optical and radar did not automatically help either. The radar-only model held up best, correctly clearing 79.4% of intact buildings, although reliable damage detection at this resolution remained difficult.',
          'That result changed how I think about this work. More data is not the same as better evidence. You have to test whether a model still works somewhere new, and be honest about where it fails. That is the direction I want to keep working in: environmental data that helps people make decisions when time, access and certainty are all limited.'
        ]
      }
    ]
  },
  {
    id: 'solar',
    code: '02',
    part: 'Dual Solar Array Wings',
    short: 'About',
    hash: 'about',
    title: 'About & Mission Focus',
    subtitle: "Hi, I'm Zaw. I'm a final-year Environmental Data Science student from Myanmar, currently based in Prague, and I work with satellite imagery to understand how our environment is changing.",
    explodeVec: new THREE.Vector3(0, 0.25, -0.9),
    camOffset: new THREE.Vector3(0.4, 3.8, 6.2),
    blocks: [
      {
        heading: 'PROFILE',
        body: [
          'What draws me to this field is not data for its own sake. I care about what the data can do for people, especially when a flood, an earthquake or a changing landscape forces decisions to be made quickly and with incomplete information. That is why my work so far has centred on Earth observation and geospatial machine learning, and why I am most interested in problems where a good map can change what happens next.',
          "I am finishing my bachelor's degree at the Czech University of Life Sciences in 2027, and I want to keep building towards work in disaster response, climate risk and environmental monitoring.",
          'If you are working on something in that space, whether in research or in practice, I would genuinely like to hear from you.'
        ]
      },
      {
        heading: 'LANGUAGES & BASE',
        body: 'Burmese (native) / English (proficient) / Based in Prague'
      }
    ]
  },
  {
    id: 'bus',
    code: '03',
    part: 'PRIMA Service Module',
    short: 'Stack',
    hash: 'stack',
    title: 'Tech Stack & Systems',
    subtitle: 'These are the tools I use to take satellite imagery from raw data to a map someone can actually make a decision from.',
    explodeVec: new THREE.Vector3(0, 0.1, 0),
    camOffset: new THREE.Vector3(4.2, 2.2, 4.4),
    blocks: [
      {
        heading: 'HOW I WORK',
        body: [
          'Most of my workflow starts in Google Earth Engine, where I find and prepare Sentinel imagery, and in SNAP when I need to work with radar data more directly. From there, I move into Python, using Rasterio, GeoPandas and NumPy to align rasters with building footprints and other vector data, and PyTorch when the problem calls for a model such as a U-Net. QGIS and ArcGIS Pro are where I check the results visually, build maps and ask whether what the model produced still makes sense on the ground. I keep the work in Git so that each step can be retraced.',
          'I am still deepening my understanding of several of these tools, and I would rather say that plainly than claim mastery I have not earned yet. What matters to me is not collecting tool names. It is understanding what each step in the pipeline is doing, where it can go wrong, and how I would know.'
        ]
      },
      {
        heading: 'REMOTE SENSING & GIS',
        tags: ['Google Earth Engine', 'QGIS', 'ArcGIS Pro', 'SNAP / SAR']
      },
      {
        heading: 'MACHINE LEARNING & CODE',
        tags: ['Python', 'PyTorch', 'NumPy', 'Rasterio', 'GeoPandas', 'Git']
      }
    ]
  },
  {
    id: 'payload',
    code: '04',
    part: 'Payload Module & Truss',
    short: 'Projects',
    hash: 'projects',
    title: 'Selected Projects',
    subtitle: 'Applied geospatial experiments, open-source pipelines, and interactive visualizations.',
    explodeVec: new THREE.Vector3(0, 1.35, 0.3),
    camOffset: new THREE.Vector3(-4.0, 2.4, 4.6),
    blocks: [
      {
        heading: '01 · Post-Earthquake Damage Mapping',
        body: 'Co-registered 12-band multimodal pipeline combining Sentinel-1 SAR, Sentinel-2 L2A, OSM building footprints, and U-Net segmentation.'
      },
      {
        heading: '02 · Sentinel-1 Exploded Portfolio',
        body: 'Interactive PBR Three.js spacecraft built with procedural Kapton MLI, GaAs solar cell, and slotted waveguide textures.'
      }
    ]
  },
  {
    id: 'comms',
    code: '05',
    part: 'Optical & RF Comms',
    short: 'Contact',
    hash: 'contact',
    title: 'Contact & Downlink',
    subtitle: "If something here has sparked an idea, or you think we should be working on the same problem, I'd like to hear from you.",
    explodeVec: new THREE.Vector3(-1.35, 1.25, -0.65),
    camOffset: new THREE.Vector3(-4.4, 2.0, 3.2),
    blocks: [
      {
        heading: 'GET IN TOUCH',
        body: [
          "I'm open to research collaborations, internships and student roles in Earth observation, particularly where the work touches disaster response, climate risk or environmental monitoring. I'm also happy to talk about my thesis, including the parts that did not work as well as I hoped. Sometimes those are the most useful parts to discuss.",
          'Email is the best way to reach me. I read everything that comes in, even if I cannot always reply straight away.'
        ],
        email: 'zawlinmaung054@gmail.com',
        actions: [
          { label: 'Copy Email', copy: 'zawlinmaung054@gmail.com' },
          { label: 'GitHub', href: 'https://github.com/zawlinmaung6684' },
          { label: 'LinkedIn', href: 'https://www.linkedin.com/in/zawlinmaung/' }
        ]
      }
    ]
  },
  {
    id: 'propulsion',
    code: '06',
    part: 'Propulsion Module',
    short: 'Timeline',
    hash: 'timeline',
    title: 'Education & Milestones',
    subtitle: 'My path into Earth observation has been built step by step, from coursework in Prague to field-based training abroad and, most recently, my thesis.',
    explodeVec: new THREE.Vector3(1.55, 0.0, -0.45),
    camOffset: new THREE.Vector3(5.0, 1.5, 3.6),
    blocks: [
      {
        heading: 'THE ROAD SO FAR',
        milestones: [
          {
            heading: '2023–2027 — BSc in Environmental Data Science, Prague.',
            body: 'I am in my final year at the Faculty of Environmental Sciences at the Czech University of Life Sciences, where I have focused on remote sensing, GIS and machine learning for environmental problems. My current grade average is 1.59 on the Czech scale, where 1.0 is the best possible mark.'
          },
          {
            heading: '2025 — Erasmus+ training in Bucharest.',
            body: 'In October 2025 I took part in a blended intensive programme in Romania on GNSS, UAV and LiDAR surveying. It widened my view beyond satellites alone and showed me how measurements taken from the ground and the air fit together with the imagery I work with from space.'
          },
          {
            heading: "2026 — Bachelor's thesis completed.",
            body: 'This year I finished my thesis on earthquake damage assessment in Myanmar, building and honestly benchmarking optical, radar and combined Sentinel-1/2 models. It is the piece of work that brought everything I had been studying into one place, and you can read more about it in the Research & Thesis section.'
          },
          {
            heading: '2027 — Graduation.',
            body: 'I expect to complete my bachelor\'s degree in June 2027, and I am now looking for the research and applied opportunities where I can put this training to work.'
          }
        ]
      }
    ]
  }
];
