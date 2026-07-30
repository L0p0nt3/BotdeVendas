const { DataTypes } = require('sequelize');
const { sequelize } = require('../database/database');

const Product = sequelize.define('Product', {
    // Identificador único composto: "magalu:<id>" ou "ml:<id>"
    uid: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: true,
    },
    source: {
        type: DataTypes.STRING, // 'magalu' | 'mercadolivre'
        allowNull: false,
    },
    title: {
        type: DataTypes.STRING,
        allowNull: false,
    },
    originalPrice: {
        type: DataTypes.FLOAT,
    },
    discountPrice: {
        type: DataTypes.FLOAT,
    },
    discountPct: {
        type: DataTypes.INTEGER,
        defaultValue: 0,
    },
    installmentText: {
        type: DataTypes.STRING,
        defaultValue: '',
    },
    imageUrl: {
        type: DataTypes.TEXT,
        defaultValue: null,
    },
    url: {
        type: DataTypes.TEXT,
        allowNull: false,
    },
    sentToWhatsApp: {
        type: DataTypes.BOOLEAN,
        defaultValue: false,
    },
});

module.exports = Product;
