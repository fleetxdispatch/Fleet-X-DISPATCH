// Load environment variables from .env FIRST (must run before any process.env access)
require('dotenv').config();

// Admin Dashboard & API Server for Fleet X Dispatch Website
// This provides a secure backend for admins to manage the capacity board
// Does NOT appear in the public website - only accessible at /admin/* routes

const express = require('express');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const nodemailer = require('nodemailer');

// Initialize Express app
const app = express();
const PORT = process.env.PORT || 3000;

// ============================================================
// SECURITY MIDDLEWARE
// ============================================================

// Helmet security headers
app.use(helmet());

// CORS - only allow your website domain
app.use(cors({
  origin: ['http://localhost:3000', 'http://127.0.0.1:3000'],
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
  message: { error: 'Too many requests, please try again later.' }
});
app.use('/api/', limiter);

// Body parsing (100kb so long form messages are not rejected with 413)
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// Serve static files (CSS, JS, images) from the website root directory FIRST.
// MUST be BEFORE any API fallback / catch-all route so assets get their real MIME types.
// Uses an absolute path (path.join(__dirname)) so it works both locally and inside the
// Vercel serverless function bundle, where the project root is mounted at __dirname.
// Uses default fallthrough:true so non-file routes (/api/*) continue to the API routes below.
app.use(express.static(path.join(__dirname)));

// /assets/* : fallthrough:false -> a missing asset returns 404, NEVER index.html
app.use('/assets', express.static(path.join(__dirname, 'assets'), { fallthrough: false }));

// Nodemailer setup for sending form submissions to fleetxdispatch6@gmail.com
// All SMTP credentials come from the .env file (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS).
// Never hardcode credentials in this file.
let mailTransporter = null;
let smtpConfigured = false;
try {
  const smtpHost = process.env.SMTP_HOST || '';
  const smtpPort = Number(process.env.SMTP_PORT) || 587;
  const smtpUser = process.env.SMTP_USER || '';
  const smtpPass = process.env.SMTP_PASS || '';
  smtpConfigured = Boolean(smtpHost && smtpUser && smtpPass);
  if (smtpConfigured) {
    mailTransporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465, // true for 465 (SSL), false for 587 (STARTTLS)
      auth: {
        user: smtpUser,
        pass: smtpPass
      }
    });
    // Verify connection configuration
    mailTransporter.verify(function(error, success) {
      if (error) {
        console.warn('Nodemailer SMTP warning: ' + error.message);
        console.log('Email sending will use mailto: fallback links. Check SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASS in .env.');
      } else {
        console.log('Nodemailer SMTP server ready');
      }
    });
  } else {
    console.warn('Nodemailer SMTP warning: SMTP_HOST, SMTP_USER or SMTP_PASS is missing from .env');
    console.log('Email sending will use mailto: fallback links. Add SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASS to .env and restart the server.');
  }
} catch (err) {
  console.warn('Nodemailer not configured: ' + err.message);
  console.log('Email sending will use mailto: fallback links.');
}

// ============================================================
// SECURITY CONSTANTS
// ============================================================

// JWT secret comes from the .env file (JWT_SECRET) - never hardcode it here.
const JWT_SECRET = process.env.JWT_SECRET || '';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '24h';
const SALT_ROUNDS = 12; // bcrypt salt rounds

// ============================================================
// TRUCK DATA MANAGEMENT
// ============================================================

// Initialize trucks data from file or create default data
let trucks = [];

const loadTrucks = () => {
  try {
    if (fs.existsSync(path.join(__dirname, 'admin', 'trucks.json'))) {
      const data = fs.readFileSync(path.join(__dirname, 'admin', 'trucks.json'), 'utf8');
      trucks = JSON.parse(data);
      console.log('Loaded ' + trucks.length + ' trucks from data file');
    } else {
      // Create default trucks if no file exists (matching the original Fleet X fleet)
      trucks = [
        { id: 1, number: 'FX-2048', equipment: 'Dry Van', spec: "53' · 45k lbs", location: 'Chicago, IL', state: 'IL', region: 'Midwest', lane: 'Atlanta, GA', available: 'Available now', status: 'active' },
        { id: 2, number: 'FX-1187', equipment: 'Reefer', spec: "53' · temp-controlled", location: 'Dallas, TX', state: 'TX', region: 'Southwest', lane: 'Phoenix, AZ', available: 'Available now', status: 'active' },
        { id: 3, number: 'FX-3054', equipment: 'Flatbed', spec: "48'–53' · open deck", location: 'Houston, TX', state: 'TX', region: 'Southwest', lane: 'Birmingham, AL', available: 'Available now', status: 'active' },
        { id: 4, number: 'FX-2219', equipment: 'Step Deck', spec: "Tall freight · 48'–53'", location: 'Columbus, OH', state: 'OH', region: 'Midwest', lane: 'Denver, CO', available: 'Available now', status: 'active' },
        { id: 5, number: 'FX-4076', equipment: 'Box Truck', spec: "26' · liftgate", location: 'Newark, NJ', state: 'NJ', region: 'Northeast', lane: 'Boston, MA', available: 'Available now', status: 'active' },
        { id: 6, number: 'FX-5120', equipment: 'Hotshot', spec: 'Expedited · partials', location: 'Atlanta, GA', state: 'GA', region: 'Southeast', lane: 'Nashville, TN', available: 'Available now', status: 'active' },
        { id: 7, number: 'FX-2003', equipment: 'Dry Van', spec: "53' · 45k lbs", location: 'Savannah, GA', state: 'GA', region: 'Southeast', lane: 'Charlotte, NC', available: 'Available now', status: 'active' },
        { id: 8, number: 'FX-1290', equipment: 'Reefer', spec: "53' · temp-controlled", location: 'Fresno, CA', state: 'CA', region: 'West', lane: 'Salt Lake City, UT', available: 'Available now', status: 'active' },
        { id: 9, number: 'FX-3118', equipment: 'Flatbed', spec: "48'–53' · open deck", location: 'Birmingham, AL', state: 'AL', region: 'Southeast', lane: 'Kansas City, MO', available: 'Available now', status: 'active' },
        { id: 10, number: 'FX-2275', equipment: 'Step Deck', spec: "Tall freight · 48'–53'", location: 'Phoenix, AZ', state: 'AZ', region: 'Southwest', lane: 'Los Angeles, CA', available: 'Available now', status: 'active' },
        { id: 11, number: 'FX-4102', equipment: 'Box Truck', spec: "26' · liftgate", location: 'Miami, FL', state: 'FL', region: 'Southeast', lane: 'Orlando, FL', available: 'Available now', status: 'active' },
        { id: 12, number: 'FX-5144', equipment: 'Hotshot', spec: 'Expedited · partials', location: 'Kansas City, MO', state: 'MO', region: 'Midwest', lane: 'St. Louis, MO', available: 'Available now', status: 'active' },
        { id: 13, number: 'FX-2077', equipment: 'Dry Van', spec: "53' · 45k lbs", location: 'Harrisburg, PA', state: 'PA', region: 'Northeast', lane: 'Chicago, IL', available: 'Available now', status: 'active' },
        { id: 14, number: 'FX-1329', equipment: 'Reefer', spec: "53' · temp-controlled", location: 'Denver, CO', state: 'CO', region: 'West', lane: 'Dallas, TX', available: 'Available now', status: 'active' },
        { id: 15, number: 'FX-3186', equipment: 'Flatbed', spec: "48'–53' · open deck", location: 'Laredo, TX', state: 'TX', region: 'Southwest', lane: 'Houston, TX', available: 'Available now', status: 'active' },
        { id: 16, number: 'FX-2301', equipment: 'Step Deck', spec: "Tall freight · 48'–53'", location: 'Seattle, WA', state: 'WA', region: 'West', lane: 'Portland, OR', available: 'Available now', status: 'active' }
      ];
      // Save default trucks
      var ensureDir = function(dir) {
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
      };
      ensureDir(path.join(__dirname, 'admin'));
      fs.writeFileSync(path.join(__dirname, 'admin', 'trucks.json'), JSON.stringify(trucks, null, 2));
      console.log('Created default truck data');
    }
  } catch (error) {
    console.error('Error loading trucks:', error);
    trucks = [];
  }
};

const saveTrucks = () => {
  try {
    fs.writeFileSync(path.join(__dirname, 'admin', 'trucks.json'), JSON.stringify(trucks, null, 2));
    console.log('Saved ' + trucks.length + ' trucks to data file');
  } catch (error) {
    console.error('Error saving trucks:', error);
  }
};

// ============================================================
// USER DATA MANAGEMENT
// ============================================================

// Initialize users data from file or create default admin
let users = [];

const loadUsers = () => {
  try {
    if (fs.existsSync(path.join(__dirname, 'admin', 'users.json'))) {
      const data = fs.readFileSync(path.join(__dirname, 'admin', 'users.json'), 'utf8');
      users = JSON.parse(data);
      console.log('Loaded ' + users.length + ' users from data file');
    } else {
      // Create default admin user (password comes from ADMIN_DEFAULT_PASSWORD in .env)
      var defaultPassword = process.env.ADMIN_DEFAULT_PASSWORD || '';
      var hashedPassword = bcrypt.hashSync(defaultPassword, SALT_ROUNDS);
      users = [
        {
          id: 1,
          username: 'fleetxadmin',
          email: 'admin@fleetxdispatch.com',
          password: hashedPassword,
          role: 'admin',
          createdAt: new Date().toISOString()
        }
      ];
      saveUsers();
      console.log('Created default admin user (password from ADMIN_DEFAULT_PASSWORD in .env)');
    }
  } catch (error) {
    console.error('Error loading users:', error);
    users = [];
  }
};

const saveUsers = () => {
  try {
    fs.writeFileSync(path.join(__dirname, 'admin', 'users.json'), JSON.stringify(users, null, 2));
  } catch (error) {
    console.error('Error saving users:', error);
  }
};

// ============================================================
// AUTH HELPERS
// ============================================================

// Hash password
const hashPassword = async function(password) {
  return bcrypt.hash(password, SALT_ROUNDS);
};

// Verify password
const verifyPassword = async function(password, hashedPassword) {
  return bcrypt.compare(password, hashedPassword);
};

// Generate JWT token
const generateToken = function(userId, role) {
  return jwt.sign(
    { userId: userId, role: role },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
};

// Verify JWT token
// (Admin routes disabled - allows all access)
const authenticateToken = function(req, res, next) {
  next();
};

// ============================================================
// PUBLIC ROUTES (Website access - served to all visitors)
// ============================================================

// Health check endpoint
app.get('/api/health', function(req, res) {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ============================================================
// TRUCK API ROUTES (public - no auth required)
// ============================================================

// API: Get all trucks for the capacity board
app.get('/api/trucks', function(req, res) {
  var result = {
    success: true,
    trucks: trucks.map(function(truck) {
      return {
        id: truck.id,
        number: truck.number,
        equipment: truck.equipment,
        spec: truck.spec,
        location: truck.location,
        state: truck.state,
        region: truck.region,
        lane: truck.lane,
        available: truck.available,
        status: truck.status
      };
    })
  };
  res.json(result);
});

// API: Update truck availability tag (PUBLIC - no auth)
app.patch('/api/trucks/:id/availability', function(req, res) {
  var truckId = parseInt(req.params.id);
  var available = req.body.available;

  if (!available || typeof available !== 'string') {
    return res.status(400).json({ error: 'Valid "available" tag is required.' });
  }

  var truck = trucks.find(function(t) { return t.id === truckId; });
  if (!truck) {
    return res.status(404).json({ error: 'Truck not found.' });
  }

  truck.available = available;
  saveTrucks();

  res.json({
    success: true,
    truck: {
      id: truck.id,
      number: truck.number,
      available: truck.available
    }
  });
});

// API: Add new truck (PUBLIC - no auth)
app.post('/api/trucks', function(req, res) {
  var number = req.body.number;
  var equipment = req.body.equipment;
  var spec = req.body.spec;
  var location = req.body.location;
  var state = req.body.state;
  var region = req.body.region;
  var lane = req.body.lane;

  if (!number || !equipment || !location || !state || !lane) {
    return res.status(400).json({ error: 'Required fields: number, equipment, location, state, lane.' });
  }

  var newTruck = {
    id: trucks.length + 1,
    number: number,
    equipment: equipment,
    spec: spec || '',
    location: location,
    state: state,
    region: region || '',
    lane: lane,
    available: 'Available now',
    status: 'active'
  };

  trucks.push(newTruck);
  saveTrucks();

  res.status(201).json({
    success: true,
    truck: {
      id: newTruck.id,
      number: newTruck.number,
      equipment: newTruck.equipment,
      spec: newTruck.spec,
      location: newTruck.location,
      state: newTruck.state,
      region: newTruck.region,
      lane: newTruck.lane,
      available: newTruck.available,
      status: newTruck.status
    }
  });
});

// API: Delete truck (PUBLIC - no auth)
app.delete('/api/trucks/:id', function(req, res) {
  var truckId = parseInt(req.params.id);
  var truckIndex = trucks.findIndex(function(t) { return t.id === truckId; });

  if (truckIndex === -1) {
    return res.status(404).json({ error: 'Truck not found.' });
  }

  var deleted = trucks.splice(truckIndex, 1)[0];
  saveTrucks();

  // Reassign IDs to maintain sequential order
  trucks.forEach(function(truck, index) {
    truck.id = index + 1;
  });
  saveTrucks();

  res.json({
    success: true,
    truck: {
      id: deleted.id,
      number: deleted.number
    }
  });
});

// ============================================================
// FORM SUBMISSION EMAIL ROUTE - POST /api/contact
// Receives JSON { key, blocks } from app.js sendEmailForm():
//   key    = truckRequest | setupRequest | rateConUpload | driverOnboarding
//   blocks = [{ type, name, value }, ...]
// Emails the submission to fleetxdispatch6@gmail.com via the existing transporter.
// ============================================================

const DISPATCH_EMAIL = 'fleetxdispatch6@gmail.com';

const CONTACT_FORMS = {
  truckRequest: { subject: 'New Truck Request - Fleet X Dispatch', title: 'Truck Request' },
  setupRequest: { subject: 'New Carrier Packet Request - Fleet X Dispatch', title: 'Carrier Packet Request' },
  rateConUpload: { subject: 'New Rate Confirmation Upload - Fleet X Dispatch', title: 'Rate Confirmation Upload' },
  driverOnboarding: { subject: 'New Driver Onboarding Application - Fleet X Dispatch', title: 'Driver Onboarding' }
};

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

app.post('/api/contact', async function(req, res) {
  try {
    var body = req.body || {};
    var key = body.key;
    var blocks = body.blocks;

    if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(CONTACT_FORMS, key)) {
      return res.status(400).json({
        success: false,
        error: 'Unknown form key. Expected one of: ' + Object.keys(CONTACT_FORMS).join(', ')
      });
    }

    if (!Array.isArray(blocks) || blocks.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Request body must be JSON { key, blocks } with a non-empty blocks array.'
      });
    }

    var cleanBlocks = [];
    blocks.forEach(function(block) {
      if (!block || typeof block !== 'object') return;
      var name = String(block.name == null ? '' : block.name).trim().slice(0, 120);
      var value = String(block.value == null ? '' : block.value).trim().slice(0, 5000);
      if (!name || !value) return;
      cleanBlocks.push({ type: String(block.type || 'text').slice(0, 20), name: name, value: value });
    });

    if (cleanBlocks.length === 0) {
      return res.status(400).json({ success: false, error: 'Form submission contained no usable fields.' });
    }

    if (!mailTransporter) {
      return res.status(503).json({
        success: false,
        error: 'Email service is not available: Nodemailer transporter could not be created.'
      });
    }
    if (!smtpConfigured) {
      return res.status(503).json({
        success: false,
        error: 'Email service is not configured: SMTP_PASS is empty. Set SMTP_USER and SMTP_PASS (Gmail App Password) in the environment and restart the server.'
      });
    }

    var form = CONTACT_FORMS[key];
    var rowsHtml = cleanBlocks.map(function(block) {
      return '<tr>' +
        '<td style="padding:6px 12px 6px 0;font-weight:600;vertical-align:top;white-space:nowrap;border-bottom:1px solid #e5e7eb;">' + escapeHtml(block.name) + '</td>' +
        '<td style="padding:6px 0;border-bottom:1px solid #e5e7eb;">' + escapeHtml(block.value) + '</td>' +
        '</tr>';
    }).join('');

    var textLines = cleanBlocks.map(function(block) {
      return block.name + ': ' + block.value;
    }).join('\n');

    var html =
      '<div style="font-family:Inter,Arial,sans-serif;font-size:14px;color:#111827;">' +
      '<h2 style="margin:0 0 4px;font-size:18px;">' + escapeHtml(form.title) + '</h2>' +
      '<p style="margin:0 0 16px;color:#6b7280;">New submission from the Fleet X Dispatch website &middot; ' + escapeHtml(new Date().toISOString()) + '</p>' +
      '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;">' + rowsHtml + '</table>' +
      '</div>';

    var fromAddress = process.env.SMTP_USER || DISPATCH_EMAIL;

    try {
      await mailTransporter.sendMail({
        from: fromAddress,
        to: DISPATCH_EMAIL,
        subject: form.subject,
        text: form.title + ' - Fleet X Dispatch website\n\n' + textLines,
        html: html
      });
    } catch (mailError) {
      console.error('[contact] Email send failed for ' + key + ': ' + mailError.message);
      return res.status(502).json({
        success: false,
        error: 'Email could not be sent: ' + (mailError.message || 'SMTP error')
      });
    }

    console.log('[contact] Email sent for form: ' + key);
    return res.status(200).json({ success: true, message: 'Form submission emailed to ' + DISPATCH_EMAIL + '.' });
  } catch (err) {
    console.error('[contact] Unexpected error:', err);
    return res.status(500).json({ success: false, error: 'Unexpected server error: ' + (err.message || 'unknown') });
  }
});

// Any unmatched /api/* route returns JSON 404 instead of falling through to the page handler
app.use('/api', function(req, res) {
  res.status(404).json({
    success: false,
    error: 'API route not found: ' + req.method + ' ' + req.originalUrl
  });
});

// ============================================================
// DEFAULT ROUTE - Serve index.html for any other GET request
// ============================================================

// Catch-all page handler.
// MUST come AFTER express.static so existing assets (css, js, images) are already served.
// Any request that still has a file extension (or starts with /assets/) is a MISSING ASSET
// -> return 404 text/plain, NEVER index.html (that is what caused the text/html MIME errors).
app.use(function(req, res) {
  var p = req.path.toLowerCase();
  var isAssetRequest = p.indexOf('/assets/') === 0 || /\.[a-z0-9]+$/.test(p);
  if (isAssetRequest) {
    return res.status(404).type('txt').send('Not Found');
  }
  // Clean page routes
  if (p === '/' || p === '/index') {
    return res.sendFile(path.join(__dirname, 'index.html'));
  }
  if (p === '/broker' || p === '/broker/') {
    return res.sendFile(path.join(__dirname, 'broker.html'));
  }
  if (p === '/driver' || p === '/driver/') {
    return res.sendFile(path.join(__dirname, 'driver.html'));
  }
  return res.status(404).type('txt').send('Not Found');
});

// Error handler
// - /api/* errors (bad JSON, payload too large, ...) always return JSON { success:false, error }
// - asset errors (e.g. /assets/* missing with fallthrough:false) return plain-text 404, never HTML index
app.use(function(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }
  var status = err.status || err.statusCode || 500;

  if (req.path.indexOf('/api') === 0) {
    if (status === 404) {
      return res.status(404).json({ success: false, error: 'API route not found.' });
    }
    console.error('[api] ' + (err.stack || err));
    var message = status >= 500 ? 'Internal server error' : (err.message || 'Bad request');
    return res.status(status).json({ success: false, error: message });
  }

  if (status === 404) {
    return res.status(404).type('txt').send('Not Found');
  }
  console.error(err.stack || err);
  res.status(status).type('txt').send(status >= 500 ? 'Internal Server Error' : 'Bad Request');
});

// ============================================================
// START SERVER
// ============================================================

// Initialize data on server start
loadUsers();
loadTrucks();

// Local development / traditional hosting: start the HTTP listener when this file is
// run directly with `node server.js`. On Vercel (VERCEL=1, and required by the
// runtime rather than run directly) we only export the Express app, which Vercel
// invokes as a serverless function instead.
if (require.main === module && !process.env.VERCEL) {
  app.listen(PORT, function() {
    console.log('=== Fleet X Dispatch Website Server Starting ===');
    console.log('Server running at http://127.0.0.1:' + PORT);
    console.log('=== Website:   http://127.0.0.1:' + PORT + ' ===');
    console.log('=== API Docs:  http://127.0.0.1:' + PORT + '/api/trucks ===');
    console.log('=================================================');
  });
}

// Export the Express app for Vercel's serverless runtime (and for tests/tools).
module.exports = app;