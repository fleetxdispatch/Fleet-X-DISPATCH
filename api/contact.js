// Vercel Serverless Function for POST /api/contact.
//
// Standalone counterpart to the POST /api/contact route in server.js. The
// Vercel project is deployed as a static site (Framework Preset: Other), so
// server.js is not executed there; this function handles form submissions and
// emails them to fleetxdispatch6@gmail.com using the same SMTP_* environment
// variables as the local Express server.
//
// Request body: { key, blocks }
//   key    = truckRequest | setupRequest | rateConUpload | driverOnboarding
//   blocks = [{ type, name, value }, ...]
// Responses:
//   200 { ok: true }
//   4xx/5xx { error: "Readable message" }

'use strict';

const nodemailer = require('nodemailer');

const DISPATCH_EMAIL = 'fleetxdispatch6@gmail.com';
const MAX_BODY_BYTES = 100 * 1024; // Matches the 100kb JSON limit in server.js.

const CONTACT_FORMS = {
  truckRequest: { subject: 'New Truck Request - Fleet X Dispatch', title: 'Truck Request' },
  setupRequest: { subject: 'New Carrier Packet Request - Fleet X Dispatch', title: 'Carrier Packet Request' },
  rateConUpload: { subject: 'New Rate Confirmation Upload - Fleet X Dispatch', title: 'Rate Confirmation Upload' },
  driverOnboarding: { subject: 'New Driver Onboarding Application - Fleet X Dispatch', title: 'Driver Onboarding' }
};

let mailTransporter = null;
let transporterError = null;

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function errorMessage(err, fallback) {
  if (err && typeof err.message === 'string' && err.message.trim()) return err.message.trim();
  if (typeof err === 'string' && err.trim()) return err.trim();
  return fallback;
}

// Created once per warm lambda instance and reused across invocations.
function getTransporter() {
  if (mailTransporter || transporterError) return mailTransporter;

  const smtpHost = process.env.SMTP_HOST || '';
  const smtpPort = Number(process.env.SMTP_PORT) || 587;
  const smtpUser = process.env.SMTP_USER || '';
  const smtpPass = process.env.SMTP_PASS || '';

  if (!smtpHost || !smtpUser || !smtpPass) {
    return null;
  }

  try {
    mailTransporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465, // true for 465 (SSL), false for 587 (STARTTLS)
      auth: {
        user: smtpUser,
        pass: smtpPass
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000
    });
  } catch (err) {
    transporterError = err;
    console.error('[api/contact] Could not create Nodemailer transporter: ' + errorMessage(err, 'unknown error'));
  }

  return mailTransporter;
}

function sendJson(res, statusCode, payload) {
  if (typeof res.status === 'function') {
    return res.status(statusCode).json(payload);
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(payload));
}

function parseJson(text) {
  const trimmed = String(text == null ? '' : text).trim();
  if (!trimmed) return {};
  try {
    return JSON.parse(trimmed);
  } catch (_err) {
    const error = new Error('Request body must be valid JSON.');
    error.statusCode = 400;
    throw error;
  }
}

async function readJsonBody(req) {
  // Vercel's Node runtime normally pre-parses JSON into req.body.
  if (req.body !== undefined && req.body !== null) {
    if (Buffer.isBuffer(req.body)) return parseJson(req.body.toString('utf8'));
    if (typeof req.body === 'string') return parseJson(req.body);
    return req.body;
  }

  // Fall back to reading the raw request stream if the body was not parsed.
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_BODY_BYTES) {
      const error = new Error('Request body is too large (limit is 100 KB).');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(buffer);
  }
  return parseJson(Buffer.concat(chunks).toString('utf8'));
}

module.exports = async function handler(req, res) {
  try {
    if (req.method === 'OPTIONS') {
      res.setHeader('Allow', 'POST, OPTIONS');
      res.statusCode = 204;
      return res.end();
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      return sendJson(res, 405, { error: 'Method not allowed. Use POST.' });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (readError) {
      return sendJson(res, readError.statusCode || 400, {
        error: errorMessage(readError, 'Could not read request body.')
      });
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return sendJson(res, 400, { error: 'Request body must be JSON { key, blocks }.' });
    }

    const key = body.key;
    const blocks = body.blocks;

    if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(CONTACT_FORMS, key)) {
      return sendJson(res, 400, {
        error: 'Unknown form key. Expected one of: ' + Object.keys(CONTACT_FORMS).join(', ')
      });
    }

    if (!Array.isArray(blocks) || blocks.length === 0) {
      return sendJson(res, 400, {
        error: 'Request body must be JSON { key, blocks } with a non-empty blocks array.'
      });
    }

    const cleanBlocks = [];
    blocks.forEach(function(block) {
      if (!block || typeof block !== 'object') return;
      const name = String(block.name == null ? '' : block.name).trim().slice(0, 120);
      const value = String(block.value == null ? '' : block.value).trim().slice(0, 5000);
      if (!name || !value) return;
      cleanBlocks.push({ type: String(block.type || 'text').slice(0, 20), name: name, value: value });
    });

    if (cleanBlocks.length === 0) {
      return sendJson(res, 400, { error: 'Form submission contained no usable fields.' });
    }

    const transporter = getTransporter();
    if (!transporter) {
      if (transporterError) {
        return sendJson(res, 503, {
          error: 'Email service is not available: Nodemailer transporter could not be created.'
        });
      }
      return sendJson(res, 503, {
        error: 'Email service is not configured: set SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASS in the Vercel project Environment Variables, then redeploy.'
      });
    }

    const form = CONTACT_FORMS[key];

    const rowsHtml = cleanBlocks.map(function(block) {
      return '<tr>' +
        '<td style="padding:6px 12px 6px 0;font-weight:600;vertical-align:top;white-space:nowrap;border-bottom:1px solid #e5e7eb;">' + escapeHtml(block.name) + '</td>' +
        '<td style="padding:6px 0;border-bottom:1px solid #e5e7eb;">' + escapeHtml(block.value) + '</td>' +
        '</tr>';
    }).join('');

    const textLines = cleanBlocks.map(function(block) {
      return block.name + ': ' + block.value;
    }).join('\n');

    const html =
      '<div style="font-family:Inter,Arial,sans-serif;font-size:14px;color:#111827;">' +
      '<h2 style="margin:0 0 4px;font-size:18px;">' + escapeHtml(form.title) + '</h2>' +
      '<p style="margin:0 0 16px;color:#6b7280;">New submission from the Fleet X Dispatch website &middot; ' + escapeHtml(new Date().toISOString()) + '</p>' +
      '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;">' + rowsHtml + '</table>' +
      '</div>';

    const fromAddress = process.env.SMTP_USER || DISPATCH_EMAIL;

    try {
      await transporter.sendMail({
        from: fromAddress,
        to: DISPATCH_EMAIL,
        subject: form.subject,
        text: form.title + ' - Fleet X Dispatch website\n\n' + textLines,
        html: html
      });
    } catch (mailError) {
      const detail = errorMessage(mailError, 'SMTP error');
      console.error('[api/contact] Email send failed for ' + key + ': ' + detail);
      return sendJson(res, 502, { error: 'Email could not be sent: ' + detail });
    }

    console.log('[api/contact] Email sent for form: ' + key);
    return sendJson(res, 200, { ok: true });
  } catch (err) {
    const detail = errorMessage(err, 'unknown error');
    console.error('[api/contact] Unexpected error: ' + detail);
    return sendJson(res, 500, { error: 'Unexpected server error: ' + detail });
  }
};
