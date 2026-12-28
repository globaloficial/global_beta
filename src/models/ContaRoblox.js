const { Schema, model } = require('mongoose');

const schema = new Schema({
  _id: String,
  titular: { type: String, required: true, unique: true },
  nome: String,
  username: String,
  avatar: String
}, { versionKey: false });

module.exports = model('ContaRoblox', schema);
